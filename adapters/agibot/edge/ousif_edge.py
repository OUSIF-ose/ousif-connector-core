"""Shared part of the read-only edge agents: configuration, connector client and reporting loop.

An edge agent runs on a computer next to the robot, reads its state through the vendor SDK and reports it to the
connector. It opens no port and accepts no command. Python 3.10 or later, standard library only.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import signal
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

VERSION = "0.1.0"


class ConfigError(Exception):
    """The configuration or the Device Profile cannot be used; the message says what to change."""


class DeviceLost(Exception):
    """No current state from the device. Nothing is reported, so the connector shows the device as OFFLINE."""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def log(message: str) -> None:
    print(f"{utc_now()} {message}", flush=True)


def load_json(path: str | Path, what: str) -> dict:
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigError(f"找不到{what}：{path}") from None
    except json.JSONDecodeError as error:
        raise ConfigError(f"{what} 不是合法的 JSON：{path} 第 {error.lineno} 行，{error.msg}") from None
    if not isinstance(value, dict):
        raise ConfigError(f"{what} 必须是 JSON 对象：{path}")
    return value


def profile_digest(profile: dict) -> str:
    """SHA-256 of the canonical JSON: sorted keys, no spaces. It identifies the content and is not a signature."""
    text = json.dumps(profile, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def registration(profile: dict, adapter_id: str) -> dict:
    """The body of POST /devices. Only a Profile of a physical test device is accepted."""
    try:
        device, security, interfaces = profile["device"], profile["security"], profile["interfaces"]
        if security["trust_state"] != "TEST_UNTRUSTED":
            raise ConfigError(f"这份 Profile 的 security.trust_state 是 {security['trust_state']}，真机须写 TEST_UNTRUSTED")
        if interfaces["adapter_id"] != adapter_id:
            raise ConfigError(f"这份 Profile 的 interfaces.adapter_id 是 {interfaces['adapter_id']}，本程序只用于 {adapter_id}")
        return {
            "device_id": device["device_id"], "name": device["name"], "device_class": device["device_type"],
            "profile_id": profile["profile_id"], "profile_version": profile["profile_version"],
            "profile_digest": profile_digest(profile), "adapter_id": adapter_id, "simulation": False,
            "data_level": security["data_level"], "firmware_version": device["firmware_version"],
            "capabilities": ["只读状态上报"], "unsupported": ["任何控制指令"],
        }
    except KeyError as error:
        raise ConfigError(f"Profile 缺少字段：{error.args[0]}。请先用 ousif-protocol-spec 的 npm run check:device-profile 校验") from None


class Connector:
    def __init__(self, url: str, tenant: str, api_key: str, timeout_s: float = 3.0):
        self.base = f"{url.rstrip('/')}/connector/v1/{tenant}"
        self.api_key = api_key
        self.timeout_s = timeout_s

    def post(self, path: str, body: dict) -> dict:
        request = urllib.request.Request(
            self.base + path, method="POST", data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-API-Key": self.api_key})
        with urllib.request.urlopen(request, timeout=self.timeout_s) as response:
            return json.loads(response.read())


def describe(error: Exception) -> str:
    if isinstance(error, urllib.error.HTTPError):
        try:
            detail = json.loads(error.read())["error"]
            return f"连接器返回 {error.code} {detail['code']}：{detail['message']}"
        except Exception:  # the body is not the connector's error format
            return f"连接器返回 {error.code}"
    if isinstance(error, ValueError):
        return "连接器地址返回的不是连接器的内容，核对 connector_url"
    return f"连不上连接器：{getattr(error, 'reason', error)}"


class Agent:
    """Registers the device, then reports one current sample per interval until it is told to stop."""

    def __init__(self, connector: Connector, body: dict, reader, interval_s: float, record: Path | None = None):
        self.connector, self.body, self.reader, self.interval_s, self.record = connector, body, reader, interval_s, record
        self.boot_id = str(uuid.uuid4())
        self.sequence = 0
        self.registered = False
        self.running = True
        self.last_problem: str | None = None

    def stop(self, *_args) -> None:
        self.running = False

    def problem(self, text: str | None) -> None:
        """Logs a problem once when it appears and once when it is over, instead of once per interval."""
        if text != self.last_problem:
            log(f"问题：{text}" if text else "已恢复")
            self.last_problem = text

    def step(self) -> bool:
        """One interval. Returns True when a sample reached the connector."""
        try:
            state = self.reader.read()
        except DeviceLost as error:
            self.problem(f"读不到设备：{error}")
            return False
        self.sequence += 1
        sample = {
            "device_id": self.body["device_id"], "message_id": f"{self.boot_id}:{self.sequence}",
            "sequence": self.sequence, "occurred_at": utc_now(),
            "payload": {**state, "source": self.reader.source, "boot_id": self.boot_id, "agent_version": VERSION},
        }
        if self.record:
            with self.record.open("a", encoding="utf-8") as file:
                file.write(json.dumps(sample, ensure_ascii=False) + "\n")
        try:
            if not self.registered:
                self.connector.post("/devices", self.body)
                self.registered = True
                log(f"已登记真机 {self.body['device_id']}（只读）")
            self.connector.post("/telemetry", sample)
        except (OSError, ValueError) as error:  # URLError, HTTPError and timeouts are OSErrors
            if isinstance(error, urllib.error.HTTPError) and error.code == 404:
                self.registered = False  # the connector was reset; register again
            self.problem(describe(error))
            return False
        self.problem(None)
        return True

    def run(self, samples: int = 0) -> int:
        """Runs until stopped, or for the given number of intervals. Returns how many samples arrived."""
        arrived = done = 0
        next_at = time.monotonic()
        while self.running and (samples == 0 or done < samples):
            arrived += self.step()
            done += 1
            next_at = max(next_at + self.interval_s, time.monotonic())
            while self.running and time.monotonic() < next_at and (samples == 0 or done < samples):
                time.sleep(min(0.1, max(0.0, next_at - time.monotonic())))
        return arrived


def main(adapter_id: str, make_reader, description: str, extra_arguments=None, before_connect=None) -> int:
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--config", required=True, help="配置文件（JSON）")
    parser.add_argument("--once", action="store_true", help="只读一次设备状态并打印，不连接连接器")
    parser.add_argument("--samples", type=int, default=0, help="上报这么多次后退出；默认一直运行")
    parser.add_argument("--record", type=Path, help="把每次读到的状态追加到这个文件（JSON Lines），作测试记录")
    if extra_arguments:
        extra_arguments(parser)
    arguments = parser.parse_args()
    reader = None
    try:
        config = load_json(arguments.config, "配置文件")
        profile = load_json(config.get("profile", ""), "设备 Profile")
        body = registration(profile, adapter_id)
        api_key = os.environ.get("OUSIF_API_KEY", "")
        if not arguments.once and not api_key:
            raise ConfigError("没有设置环境变量 OUSIF_API_KEY。密钥不要写进配置文件")
        if before_connect:
            before_connect(arguments)
        reader = make_reader(config)
        reader.connect()
        if arguments.once:
            print(json.dumps(reader.read(), ensure_ascii=False, indent=2))
            return 0
        agent = Agent(Connector(config["connector_url"], config.get("tenant", "demo"), api_key), body, reader,
                      float(config.get("report_interval_ms", 1000)) / 1000, arguments.record)
        signal.signal(signal.SIGTERM, agent.stop)
        signal.signal(signal.SIGINT, agent.stop)
        log(f"开始上报：{body['device_id']} → {agent.connector.base}，每 {agent.interval_s:g} 秒一次")
        arrived = agent.run(arguments.samples)
        log(f"已停止，共上报 {arrived} 次")
        return 0 if arrived or not arguments.samples else 1
    except ConfigError as error:
        print(f"配置有误：{error}", file=sys.stderr)
        return 2
    except KeyError as error:
        print(f"配置有误：配置文件缺少 {error.args[0]}", file=sys.stderr)
        return 2
    except DeviceLost as error:
        print(f"连不上设备：{error}", file=sys.stderr)
        return 3
    finally:
        if reader is not None:
            reader.close()
