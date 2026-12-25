"""Stands in for an MQTT broker with one VDA 5050 vehicle on it.

The broker knows as much of MQTT 3.1.1 as a subscriber needs: connecting, subscribing, retained messages and keeping
the connection alive. The vehicle drives around a rectangle and publishes `connection`, `state` and `visualization`
with the field names of VDA 5050 version 2 or 3. Tests change `values`, and use `refuse`, `deny` and `drop()` for a
broker that says no or goes away.
"""
from __future__ import annotations

import json
import math
import socket
import threading
import time
from datetime import datetime, timezone

from ..protocols.vda5050 import measure, packet, text

WIDTH_M, DEPTH_M, SPEED_M_S = 12.0, 6.0, 0.8


class Vehicle:
    """What a mobile robot publishes. `values` is merged into every state message; a part that is set to None is left out."""

    state_s, motion_s = 2.0, 0.5  # how often the state and the position are published; tests shorten them

    def __init__(self, broker: "Broker", version: str = "2.1.0", state_s: float | None = None, motion_s: float | None = None):
        self.broker, self.version = broker, version
        self.state_s, self.motion_s = state_s or self.state_s, motion_s or self.motion_s
        self.third = version.startswith("3")
        self.topic = f"{'vda5050/v3' if self.third else 'uagv/v2'}/EXAMPLE/agv-01"
        self.values: dict = {}
        self.silent = False
        self.header = 0
        self.started = time.monotonic()
        self.stopping = threading.Event()
        self.connection("ONLINE")
        self.thread = threading.Thread(target=self.run, name="ousif-sim-vda5050", daemon=True)
        self.thread.start()

    def head(self) -> dict:
        self.header += 1
        stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        return {"headerId": self.header, "timestamp": stamp, "version": self.version, "manufacturer": "EXAMPLE", "serialNumber": "agv-01"}

    def connection(self, state: str) -> None:
        """ONLINE, OFFLINE, and CONNECTIONBROKEN (version 2) or CONNECTION_BROKEN and HIBERNATING (version 3). Always retained."""
        self.broker.publish(f"{self.topic}/connection", {**self.head(), "connectionState": state}, retain=True)

    def motion(self) -> dict:
        """Position and velocity on the rectangle, driven counter-clockwise from the origin."""
        along = (time.monotonic() - self.started) * SPEED_M_S % (2 * (WIDTH_M + DEPTH_M))
        for length, start, theta in ((WIDTH_M, (0.0, 0.0), 0.0), (DEPTH_M, (WIDTH_M, 0.0), math.pi / 2), (WIDTH_M, (WIDTH_M, DEPTH_M), math.pi), (DEPTH_M, (0.0, DEPTH_M), -math.pi / 2)):
            if along <= length:
                break
            along -= length
        x, y = start[0] + along * math.cos(theta), start[1] + along * math.sin(theta)
        position = {"x": round(x, 3), "y": round(y, 3), "theta": round(theta, 4), "mapId": "hall-1", "localizationScore": 0.97}
        position["localized" if self.third else "positionInitialized"] = True
        return {"mobileRobotPosition" if self.third else "agvPosition": position, "velocity": {"vx": SPEED_M_S, "vy": 0.0, "omega": 0.0}}

    def state(self) -> dict:
        power = {"charging": False, "batteryVoltage": 25.1, "batteryHealth": 96}
        power.update({"stateOfCharge": 64.0, "range": 5200} if self.third else {"batteryCharge": 64.0, "reach": 5200})
        safety = {"activeEmergencyStop" if self.third else "eStop": "NONE", "fieldViolation": False}
        message = {**self.head(), "orderId": "order-0007", "orderUpdateId": 0, "lastNodeId": "n3", "lastNodeSequenceId": 4, "nodeStates": [], "edgeStates": [],
                   "driving": True, "paused": False, "actionStates": [], "operatingMode": "AUTOMATIC", "errors": [], "information": [],
                   "powerSupply" if self.third else "batteryState": power, "safetyState": safety, **self.motion()}
        if self.third:
            message["instantActionStates"] = []
        message.update(self.values)
        return {name: value for name, value in message.items() if value is not None}

    def run(self) -> None:
        due = 0.0
        while not self.stopping.wait(self.motion_s):
            if self.silent:
                continue
            now = time.monotonic()
            if now >= due:
                due = now + self.state_s
                self.broker.publish(f"{self.topic}/state", self.state())
            extra = {"referenceStateHeaderId": self.header} if self.third else {}
            self.broker.publish(f"{self.topic}/visualization", {**self.head(), **extra, **self.motion()})

    def close(self) -> None:
        self.stopping.set()
        self.thread.join(timeout=2)


class Broker:
    def __init__(self, version: str = "2.1.0"):
        self.server = socket.create_server(("127.0.0.1", 0))
        self.url = f"mqtt://127.0.0.1:{self.server.getsockname()[1]}"
        self.lock = threading.Lock()
        self.clients: dict[socket.socket, set[str]] = {}
        self.retained: dict[str, bytes] = {}
        self.refuse = 0  # the return code of CONNACK; 4 is "bad user name or password"
        self.deny = False  # True: no subscription is granted
        self.accounts: dict[str, str] | None = None  # user names and passwords, if the broker asks for them
        self.from_clients: list[tuple[str, bytes]] = []  # what a client published; a read-only reader leaves it empty
        self.stopping = threading.Event()
        threading.Thread(target=self.accept, name="ousif-sim-broker", daemon=True).start()
        self.vehicle = Vehicle(self, version)

    def accept(self) -> None:
        while not self.stopping.is_set():
            try:
                client, _address = self.server.accept()
            except OSError:
                return
            threading.Thread(target=self.serve, args=(client,), daemon=True).start()

    def serve(self, client: socket.socket) -> None:
        buffer = bytearray()
        try:
            while True:
                data = client.recv(65536)
                if not data:
                    return
                buffer += data
                while True:
                    lengths = measure(buffer)
                    if lengths is None or len(buffer) < sum(lengths):
                        break
                    kind, body = buffer[0], bytes(buffer[lengths[0]:sum(lengths)])
                    del buffer[:sum(lengths)]
                    if kind >> 4 == 1:  # CONNECT: protocol name, level, flags, keep alive, client identifier, then user name and password
                        flags, at, fields = body[7], 10, []
                        for _field in range(1 + bool(flags & 0x80) + bool(flags & 0x40)):
                            size = int.from_bytes(body[at:at + 2], "big")
                            fields.append(body[at + 2:at + 2 + size].decode("utf-8"))
                            at += 2 + size
                        known = self.accounts is None or (len(fields) == 3 and self.accounts.get(fields[1]) == fields[2])
                        code = self.refuse or (0 if known else 4)
                        client.sendall(packet(0x20, bytes([0, code])))
                        if code:
                            return
                        with self.lock:
                            self.clients[client] = set()
                    elif kind >> 4 == 8:  # SUBSCRIBE
                        topics, at = [], 2
                        while at < len(body):
                            size = int.from_bytes(body[at:at + 2], "big")
                            topics.append(body[at + 2:at + 2 + size].decode("utf-8"))
                            at += 3 + size
                        client.sendall(packet(0x90, body[:2] + bytes([0x80 if self.deny else 0] * len(topics))))
                        if not self.deny:
                            with self.lock:
                                self.clients[client].update(topics)
                                kept = [(topic, self.retained[topic]) for topic in topics if topic in self.retained]
                            for topic, payload in kept:
                                client.sendall(packet(0x31, text(topic) + payload))  # with the retain flag
                    elif kind >> 4 == 3:  # PUBLISH from a client
                        size = int.from_bytes(body[:2], "big")
                        self.from_clients.append((body[2:2 + size].decode("utf-8"), body[2 + size + (2 if kind & 0x06 else 0):]))
                    elif kind >> 4 == 12:  # PINGREQ
                        client.sendall(packet(0xD0, b""))
                    elif kind >> 4 == 14:  # DISCONNECT
                        return
        except OSError:
            pass
        finally:
            with self.lock:
                self.clients.pop(client, None)
            client.close()

    def publish(self, topic: str, message: dict, retain: bool = False) -> None:
        payload = json.dumps(message, ensure_ascii=False).encode("utf-8")
        with self.lock:
            if retain:
                self.retained[topic] = payload
            listeners = [client for client, topics in self.clients.items() if topic in topics]
        for client in listeners:
            try:
                client.sendall(packet(0x30, text(topic) + payload))
            except OSError:
                pass

    def drop(self) -> None:
        """Ends every connection, as a broker that restarts does."""
        with self.lock:
            clients = list(self.clients)
        for client in clients:
            try:
                client.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def close(self) -> None:
        self.stopping.set()
        self.vehicle.close()
        self.server.close()
        self.drop()
