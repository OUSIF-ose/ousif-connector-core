"""Read-only reader for mobile robots and AGVs that follow VDA 5050, versions 2 and 3.

Such a vehicle publishes its state to an MQTT broker anyway. The reader subscribes to three topics of one vehicle,
`state`, `connection` and `visualization`, and publishes nothing: the MQTT client below can connect, subscribe and keep
the connection alive, and it has no code to publish a message. So it cannot send an order or an instant action.
Standard library only; MQTT 3.1.1, which VDA 5050 requires of every broker.

    "broker": "mqtt://192.168.10.5:1883"      or mqtts:// for TLS
    "topic":  "uagv/v2/ACME/agv-01"           interfaceName/majorVersion/manufacturer/serialNumber, without the last part

A user name and a password, if the broker asks for them, come from OUSIF_MQTT_USERNAME and OUSIF_MQTT_PASSWORD.
"""
from __future__ import annotations

import json
import math
import os
import socket
import ssl
import sys
import threading
import time
import uuid
from urllib.parse import urlsplit

from .. import ConfigError, DeviceLost
from . import ProtocolReader, number

REFUSALS = {1: "代理不接受 MQTT 3.1.1", 2: "代理不接受这个客户端标识", 3: "代理暂时不可用", 4: "用户名或密码不对", 5: "这个用户没有连接的权限"}
KINDS = ("state", "connection", "visualization")
LEVELS = ("URGENT", "CRITICAL", "FATAL")  # above WARNING; version 2 has only WARNING and FATAL


class Refused(Exception):
    """The broker answered and said no. Trying again does not help; a setting has to change."""


def text(value: str) -> bytes:
    data = value.encode("utf-8")
    return len(data).to_bytes(2, "big") + data


def flag(value) -> bool:
    return isinstance(value, bool)


def word(value) -> bool:
    return isinstance(value, str)


def measure(buffer: bytearray) -> tuple[int, int] | None:
    """(length of the header, length of the body) of the packet at the start of the buffer; None while it is incomplete."""
    size = 0
    for at in range(1, 5):
        if at >= len(buffer):
            return None
        size |= (buffer[at] & 0x7F) << 7 * (at - 1)
        if not buffer[at] & 0x80:
            return at + 1, size
    raise ConnectionError("代理发来的数据不是 MQTT")


def packet(kind: int, body: bytes) -> bytes:
    length, size = len(body), b""
    while True:
        length, digit = divmod(length, 128)
        size += bytes([digit | (0x80 if length else 0)])
        if not length:
            return bytes([kind]) + size + body


class Subscriber:
    """An MQTT 3.1.1 client that can only listen. `received(topic, payload)` is called for every message."""

    def __init__(self, url: str, topics: list[str], received, started=lambda: None, username: str = "", password: str = "", ca_file: str | None = None,
                 keepalive_s: int = 30):
        try:
            parts = urlsplit(url)
            self.secure, self.host, self.port = parts.scheme == "mqtts", parts.hostname, parts.port or (8883 if parts.scheme == "mqtts" else 1883)
        except ValueError:
            parts = None
        if not parts or parts.scheme not in ("mqtt", "mqtts") or not self.host or parts.path.strip("/") or parts.username or parts.password:
            raise ConfigError("broker 写成 mqtt://地址:端口，用 TLS 时写 mqtts://地址:端口；用户名和密码不写在这里")
        self.topics, self.received, self.started = topics, received, started
        self.username, self.password, self.ca_file, self.keepalive_s = username, password, ca_file, keepalive_s
        self.subscribed = threading.Event()
        self.stopping = threading.Event()
        self.problem: str | None = "还没有连接"  # None while the subscriptions stand
        self.refused: str | None = None
        self.thread = threading.Thread(target=self.run, name="ousif-mqtt", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def open(self) -> socket.socket:
        link = socket.create_connection((self.host, self.port), timeout=5)
        if self.secure:
            context = ssl.create_default_context(cafile=self.ca_file)  # checks the certificate and the name of the broker
            context.minimum_version = ssl.TLSVersion.TLSv1_2
            link = context.wrap_socket(link, server_hostname=self.host)
        flags = 0x02 | (0x80 if self.username else 0) | (0x40 if self.password else 0)  # a clean session; no will
        body = text("MQTT") + bytes([4, flags]) + self.keepalive_s.to_bytes(2, "big") + text(f"ousif-edge-{uuid.uuid4().hex[:12]}")
        body += (text(self.username) if self.username else b"") + (text(self.password) if self.password else b"")
        link.sendall(packet(0x10, body))  # CONNECT
        return link

    def session(self, link: socket.socket) -> None:
        """One connection, from CONNACK until it ends. Raises OSError when it is lost and Refused when the broker says no."""
        link.settimeout(1)
        buffer, heard, asked = bytearray(), time.monotonic(), time.monotonic()
        while not self.stopping.is_set():
            now = time.monotonic()
            if now - heard > self.keepalive_s * 1.5:
                raise ConnectionError("代理没有回应")
            if self.subscribed.is_set() and now - asked > self.keepalive_s / 2:
                link.sendall(packet(0xC0, b""))  # PINGREQ
                asked = now
            try:
                data = link.recv(65536)
            except socket.timeout:
                continue
            if not data:
                raise ConnectionError("代理关闭了连接")
            heard = time.monotonic()
            buffer += data
            while True:
                lengths = measure(buffer)
                if lengths is None or len(buffer) < sum(lengths):
                    break  # the rest of the packet is still to come
                kind, body = buffer[0], bytes(buffer[lengths[0]:sum(lengths)])
                del buffer[:sum(lengths)]
                if kind >> 4 == 2:  # CONNACK
                    if len(body) < 2 or body[1]:
                        raise Refused(REFUSALS.get(body[1] if len(body) > 1 else -1, "代理拒绝了连接"))
                    subscriptions = b"".join(text(topic) + b"\x00" for topic in self.topics)  # every one with QoS 0: nothing to acknowledge
                    link.sendall(packet(0x82, (1).to_bytes(2, "big") + subscriptions))  # SUBSCRIBE
                elif kind >> 4 == 9:  # SUBACK
                    denied = [topic for topic, code in zip(self.topics, body[2:]) if code & 0x80]
                    if denied:
                        raise Refused(f"代理不允许订阅 {'、'.join(denied)}")
                    self.started()  # before the first message of this connection
                    self.problem = None
                    self.subscribed.set()
                elif kind >> 4 == 3:  # PUBLISH
                    length = int.from_bytes(body[:2], "big")
                    start = 2 + length + (2 if kind & 0x06 else 0)  # a packet identifier follows the topic above QoS 0
                    self.received(body[2:2 + length].decode("utf-8", "replace"), body[start:])

    def run(self) -> None:
        while not self.stopping.is_set():
            link = None
            try:
                link = self.open()
                self.session(link)
            except Refused as refusal:
                self.refused = self.problem = f"MQTT 代理 {self.host}:{self.port}：{refusal}"
                return
            except (OSError, ssl.SSLError) as error:
                self.problem = f"与 MQTT 代理 {self.host}:{self.port} 的连接断开：{error}"
            finally:
                self.subscribed.clear()
                if link is not None:
                    try:
                        if self.stopping.is_set():
                            link.sendall(packet(0xE0, b""))  # DISCONNECT
                    except OSError:
                        pass
                    link.close()
            self.stopping.wait(2)  # then the same broker again

    def close(self) -> None:
        self.stopping.set()
        if self.thread.is_alive():
            self.thread.join(timeout=4)


class Vda5050Reader(ProtocolReader):
    """Subclass it with profile_id and settings_key.

    Settings: broker, topic, state_timeout_s, visualization_max_age_s, connect_timeout_s, tls_ca, simulate, simulate_version.
    """

    source = "vda5050"

    def __init__(self, config: dict):
        super().__init__(config)
        self.state_timeout_s = float(self.setting("state_timeout_s", 60))  # a vehicle sends its state at least every 30 seconds
        self.motion_age_s = float(self.setting("visualization_max_age_s", 5))
        self.client = self.broker = None

    def connect(self) -> None:
        if self.setting("simulate", False):
            from ..sim.vda5050 import Broker
            self.broker = Broker(str(self.setting("simulate_version", "2.1.0")))
            self.simulated = True
            url, topic = self.broker.url, self.broker.vehicle.topic
        else:
            url, topic = self.setting("broker"), str(self.setting("topic")).strip("/")
        if not topic or any(sign in topic for sign in "+#") or topic.rsplit("/", 1)[-1] in KINDS:
            raise ConfigError(f"topic 写一台设备的主题前缀，例如 uagv/v2/厂商/序列号，不带通配符，也不带最后的 state。现在是 {topic!r}")
        self.cut = len(topic) + 1
        ca_file = self.settings.get("tls_ca")
        # What was heard before a connection was lost says nothing about now: every connection starts without a state.
        self.client = Subscriber(url, [f"{topic}/{kind}" for kind in KINDS], self.receive, self.latest.clear, os.environ.get("OUSIF_MQTT_USERNAME", ""),
                                 os.environ.get("OUSIF_MQTT_PASSWORD", ""), str(os.path.join(self.config.get("folder", ""), ca_file)) if ca_file else None)
        self.client.start()
        timeout = float(self.setting("connect_timeout_s", 40))
        started = time.monotonic()
        told = False
        while self.latest.get("state", math.inf) is None:
            if self.client.refused:
                raise ConfigError(self.client.refused)
            lost = self.lost()
            if lost and self.client.subscribed.is_set():
                raise DeviceLost(lost)
            waited = time.monotonic() - started
            if waited > timeout:
                raise DeviceLost(self.client.problem or f"{timeout:g} 秒内没有收到 {topic}/state。核对 topic；设备至少每 30 秒发送一次状态")
            if waited > 3 and not told and self.client.subscribed.is_set():
                told = True
                print(f"已经订阅，正在等设备的下一条 state，最长 {timeout:g} 秒", file=sys.stderr, flush=True)
            time.sleep(0.05)

    def receive(self, topic: str, payload: bytes) -> None:
        try:
            message = json.loads(payload)
        except ValueError:
            return
        if isinstance(message, dict) and topic[self.cut:] in KINDS:
            self.latest.put(topic[self.cut:], message)

    def lost(self) -> str | None:
        """Why there is no current state, in the words of the vehicle's own report of its connection, or None."""
        connection = self.latest.get("connection", math.inf)
        reported = connection.get("connectionState") if connection else "ONLINE"
        return None if reported == "ONLINE" else f"设备报告的连接状态是 {reported}"

    def read(self) -> dict:
        if self.client.refused or self.client.problem:
            raise DeviceLost(self.client.refused or self.client.problem)
        lost = self.lost()
        if lost:
            raise DeviceLost(lost)
        message = self.latest.get("state", self.state_timeout_s)
        if message is None:
            raise DeviceLost(f"超过 {self.state_timeout_s:g} 秒没有收到 state")
        motion = self.latest.get("visualization", self.motion_age_s) or {}
        state: dict = {"warnings": []}
        unread: list[str] = []

        def take(target: str, source: dict, name: str, kind=number, convert=lambda value: value) -> None:
            """Copies a value of the right kind; one of another kind is named in unread_fields and not guessed."""
            if name in source:
                if kind(source[name]):
                    state[target] = convert(source[name])
                else:
                    unread.append(name)

        # Version 3 renamed three parts of the message; the reader takes whichever the vehicle sends.
        power = message.get("powerSupply") or message.get("batteryState") or {}
        take("battery_percent", power, "stateOfCharge" if "stateOfCharge" in power else "batteryCharge", lambda value: number(value) and 0 <= value <= 100, float)
        take("battery_voltage_v", power, "batteryVoltage", lambda value: number(value) and value >= 0, float)
        take("charging", power, "charging", flag)

        place = next((source[name] for source in (motion, message) for name in ("mobileRobotPosition", "agvPosition") if isinstance(source.get(name), dict)), None)
        if place is not None:
            if place.get("localized", place.get("positionInitialized")) is not True:
                state["warnings"].append("NOT_LOCALIZED")  # the vehicle says that its own position cannot be trusted
            elif all(number(place.get(axis)) for axis in ("x", "y", "theta")):
                state["position_m"] = [round(place["x"], 3), round(place["y"], 3), 0.0]  # the map of VDA 5050 is flat
                state[self.prefix + "theta_rad"] = round(place["theta"], 4)
                take(self.prefix + "map_id", place, "mapId", word)
            else:
                unread.append("x, y, theta")
        velocity = next((source["velocity"] for source in (motion, message) if isinstance(source.get("velocity"), dict)), None)
        if velocity is not None and number(velocity.get("vx")) and number(velocity.get("vy")):
            state["speed_m_s"] = round(math.hypot(velocity["vx"], velocity["vy"]), 3)
            state["body_velocity_m_s"] = [round(velocity["vx"], 3), round(velocity["vy"], 3), 0.0]  # x forward, y left; a vehicle on a floor

        take("control_mode", message, "operatingMode", word)
        safety = message.get("safetyState") if isinstance(message.get("safetyState"), dict) else {}
        take("emergency_stop", safety, "activeEmergencyStop" if "activeEmergencyStop" in safety else "eStop", word, lambda value: value != "NONE")
        if safety.get("fieldViolation") is True:
            state["warnings"].append("FIELD_VIOLATION")
        errors = [error for error in message.get("errors", []) if isinstance(error, dict)] if isinstance(message.get("errors"), list) else None
        if errors is not None:
            state["alert_codes"] = list(dict.fromkeys(error["errorType"] for error in errors if word(error.get("errorType"))))
            worst = max((LEVELS.index(error["errorLevel"]) for error in errors if error.get("errorLevel") in LEVELS), default=None)
            if worst is not None:
                state["warnings"].append(f"ERROR_{LEVELS[worst]}")
        for target, name, kind in (("driving", "driving", flag), ("paused", "paused", flag), ("order_id", "orderId", word), ("last_node_id", "lastNodeId", word)):
            take(self.prefix + target, message, name, kind)
        if unread:
            state["unread_fields"] = unread
        state.update(self.vendor_state(lambda kind: self.latest.get(kind, self.state_timeout_s)))
        return state

    def close(self) -> None:
        if self.client is not None:
            self.client.close()
            self.client = None
        if self.broker is not None:
            self.broker.close()
            self.broker = None
        self.latest.clear()
