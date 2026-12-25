"""Shared part of the read-only edge agents, the same for every vendor.

An edge agent runs on a computer next to a device, reads its state through the vendor's interface and reports it to the
connector. It opens no port and accepts no command. This module does everything except the reading: configuration,
registration, reporting, recovery and the check of the reported state. A new device needs one subclass of Reader;
`ousif-edge new <vendor> <model>` creates one that runs. Python 3.10 or later, standard library only.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import math
import os
import re
import signal
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import NamedTuple

__version__ = "0.4.0"
VERSION = __version__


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


class ReadOnly:
    """The only door to a vendor SDK object: calling a function that is not on the list raises AttributeError."""

    def __init__(self, sdk_object, functions):
        self._sdk_object = sdk_object
        self._functions = frozenset(functions)

    def __getattr__(self, name):
        if name not in self._functions:
            raise AttributeError(f"{name} is not a read-only function")
        return getattr(self._sdk_object, name)


class Confirm(NamedTuple):
    """For a device that reacts to being connected: the argument a person on site must type before the agent connects."""
    flag: str
    help: str
    refusal: str


class Reader:
    """What the agent has to know about one model. Subclass it, fill in the attributes and write connect() and read()."""

    profile_id = ""  # must equal profile_id in the Device Profile
    adapter_id = "ousif-edge-readonly"  # built into the connector; for every model without an adapter of its own
    source = ""  # the vendor interface that the values come from; part of every report
    reconnect = False  # True: after DeviceLost, call close() and connect() again; not needed if the SDK reconnects itself
    confirm: Confirm | None = None  # with it, only a person connects the device: the agent never reconnects
    simulated = False  # connect() sets it to True when the values come from a stand-in and not from a device

    def __init__(self, config: dict):
        self.config = config

    def connect(self) -> None:
        """Connects to the device. Raises ConfigError for a setting to change and DeviceLost if it does not answer."""
        raise NotImplementedError

    def read(self) -> dict:
        """The current state, with the names and units of schemas/device-state.schema.json. Raises DeviceLost without one."""
        raise NotImplementedError

    def close(self) -> None:
        """Called once at the end, also after an error."""


STATE_FIELDS = load_json(Path(__file__).parent / "schemas/device-state.schema.json", "通用状态字段表")["properties"]
OWN_NOTES = {"warnings", "unread_fields"}  # written by the agent, not read from the device
KINDS = {"number": (int, float), "string": str, "boolean": bool, "array": (list, tuple), "object": dict}
KIND_NAMES = {"number": "数字", "string": "文字", "boolean": " true 或 false", "array": "列表", "object": "对象"}


def mismatch(value, rule: dict) -> str | None:
    """Why a value does not fit its field, or None, in the words of an engineer on site. See schema.py for whole files."""
    kinds = rule["type"] if isinstance(rule["type"], list) else [rule["type"]]
    is_flag = isinstance(value, bool)
    if not any(isinstance(value, KINDS[kind]) and is_flag == (kind == "boolean") for kind in kinds):
        return f"应为{'或'.join(KIND_NAMES[kind] for kind in kinds)}，现在是 {value!r}"
    if isinstance(value, (int, float)) and not is_flag:
        low, high = rule.get("minimum", -math.inf), rule.get("maximum", math.inf)
        if not low <= value <= high:
            return f"应不小于 {low:g}，现在是 {value}" if value < low else f"应不大于 {high:g}，现在是 {value}"
    if isinstance(value, (list, tuple)):
        fewest, most = rule.get("minItems", 0), rule.get("maxItems", math.inf)
        if not fewest <= len(value) <= most:
            return f"应有 {fewest} 个值，现在有 {len(value)} 个" if fewest == most else f"值的个数不对，现在有 {len(value)} 个"
        return next(filter(None, (mismatch(item, rule["items"]) for item in value)), None)
    if isinstance(value, dict):
        for name in rule.get("required", []):
            if name not in value:
                return f"缺少 {name}"
        for name, item in value.items():
            if name not in rule["properties"]:
                return f"多了 {name}"
            problem = mismatch(item, rule["properties"][name])
            if problem:
                return f"{name} {problem}"
    return None


def remarks(state: dict, profile: dict) -> list[str]:
    """What does not fit the common state fields or the Device Profile. Empty when everything fits."""
    declared = profile["capabilities"]["properties"]
    prefix = re.split(r"[-._]", profile["profile_id"])[0] + "_"
    found = []
    for name, value in state.items():
        if name in STATE_FIELDS:
            problem = mismatch(value, STATE_FIELDS[name])
            if problem:
                found.append(f"{name}：{problem}")
        elif name not in OWN_NOTES and not name.startswith(prefix):
            found.append(f"{name}：通用状态字段表里没有这个名称。先找表里意思相同的；确实是厂商特有的，改名为 {prefix}{name}")
        if name not in OWN_NOTES and name not in declared and name.removesuffix("_text") not in declared:
            found.append(f"{name}：读到了，但 Profile 的 capabilities.properties 没有写")
    return found + [f"{name}：Profile 里写了，这次没有读到" for name in declared if name not in state]


def plain(value):
    """The same value without numpy types and array.array, which many SDKs return and JSON does not know."""
    if hasattr(value, "tolist"):
        value = value.tolist()
    if isinstance(value, dict):
        return {name: plain(item) for name, item in value.items()}
    return [plain(item) for item in value] if isinstance(value, (list, tuple)) else value


def unknown(value) -> bool:
    """SDKs use NaN for "unknown", which JSON does not allow either."""
    if isinstance(value, dict):
        return any(map(unknown, value.values()))
    if isinstance(value, list):
        return any(map(unknown, value))
    return isinstance(value, float) and not math.isfinite(value)


def tidy(state: dict) -> dict:
    """The state as it is reported: plain values, and unknown ones left out and named in unread_fields."""
    state = plain(state)
    lost = [name for name, value in state.items() if unknown(value)]
    if not lost:
        return state
    kept = {name: value for name, value in state.items() if name not in lost}
    return {**kept, "unread_fields": [*state.get("unread_fields", []), *lost]}


SIMULATED = "SIMULATED_SOURCE"  # the warning in every state that does not come from a device


def current(reader) -> dict:
    """The state as it is reported: tidy, and marked if it comes from a stand-in for the device."""
    state = tidy(reader.read())
    if reader.simulated and SIMULATED not in state.get("warnings", []):
        state["warnings"] = [*state.get("warnings", []), SIMULATED]
    return state


def profile_digest(profile: dict) -> str:
    """SHA-256 of the canonical JSON: sorted keys, no spaces. It identifies the content and is not a signature."""
    text = json.dumps(profile, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def registration(profile: dict, reader) -> dict:
    """The body of POST /devices. Accepts only the Profile of a physical test device of the model this reader is for."""
    try:
        device, security, interfaces = profile["device"], profile["security"], profile["interfaces"]
        if security["trust_state"] != "TEST_UNTRUSTED":
            raise ConfigError(f"这份 Profile 的 security.trust_state 是 {security['trust_state']}，真机须写 TEST_UNTRUSTED")
        for name, written, needed in (("profile_id", profile["profile_id"], reader.profile_id),
                                      ("interfaces.adapter_id", interfaces["adapter_id"], reader.adapter_id)):
            if written != needed:
                raise ConfigError(f"这份 Profile 的 {name} 是 {written}，本程序只用于 {needed}")
        return {
            "device_id": device["device_id"], "name": device["name"], "device_class": device["device_type"],
            "vendor": device["vendor"], "model": device["model"],
            "profile_id": profile["profile_id"], "profile_version": profile["profile_version"],
            "profile_digest": profile_digest(profile), "adapter_id": reader.adapter_id, "simulation": False,
            "data_level": security["data_level"], "firmware_version": device["firmware_version"],
            "capabilities": ["只读状态上报"], "unsupported": ["任何控制指令"],
        }
    except KeyError as error:
        raise ConfigError(f"Profile 缺少字段：{error.args[0]}。请先用 ousif-edge check 校验") from None


def unfinished(value, path: str = "") -> list[str]:
    """Where a Profile still holds a placeholder of the template instead of a fact about the device."""
    if isinstance(value, dict):
        return [found for name, item in value.items() for found in unfinished(item, f"{path}.{name}".lstrip("."))]
    return [path] if isinstance(value, str) and value.startswith("TODO") else []


class Connector:
    def __init__(self, url: str, tenant: str, api_key: str, timeout_s: float = 3.0):
        try:
            parts = urllib.parse.urlsplit(str(url))
            usable = parts.scheme in ("http", "https") and bool(parts.hostname) and (parts.port or 1) > 0
        except ValueError:  # a port that is not a number
            usable = False
        if not usable:
            raise ConfigError(f"connector_url 写成 http://地址:端口，例如 http://127.0.0.1:18080，现在是 {url!r}")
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
    if isinstance(error, http.client.HTTPException):
        return f"连接器的回应不完整：{type(error).__name__}"
    return f"连不上连接器：{getattr(error, 'reason', error)}"


class Agent:
    """Registers the device, then reports one current sample per interval until it is told to stop."""

    def __init__(self, connector: Connector, body: dict, reader, interval_s: float, record: Path | None = None):
        self.connector, self.body, self.reader, self.interval_s, self.record = connector, body, reader, interval_s, record
        self.boot_id = str(uuid.uuid4())
        self.sequence = 0
        self.registered = False
        self.lost = False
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
            if self.lost and self.reader.reconnect and not self.reader.confirm:
                self.reader.close()
                self.reader.connect()
            state = current(self.reader)
        except DeviceLost as error:
            self.lost = True
            self.problem(f"读不到设备：{error}")
            return False
        except Exception as error:  # whatever a vendor SDK raises must not end a test that runs for hours
            self.lost = True
            self.problem(f"读取函数出错：{type(error).__name__}: {error}")
            return False
        self.lost = False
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
        except (OSError, ValueError, http.client.HTTPException) as error:  # URLError, HTTPError and timeouts are OSErrors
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


def plain_output() -> None:
    """Chinese messages must not end the program on a console that cannot show them, such as an English Windows."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")


def main(make_reader, description: str) -> int:
    """The command line of an agent. Exit codes: 0 finished, 1 nothing arrived, 2 a setting to change, 3 no device."""
    plain_output()
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--config", required=True, help="配置文件（JSON）")
    parser.add_argument("--once", action="store_true", help="只读一次设备状态并打印，不连接连接器")
    parser.add_argument("--samples", type=int, default=0, help="上报这么多次后退出；默认一直运行")
    parser.add_argument("--record", type=Path, help="把每次读到的状态追加到这个文件（JSON Lines），作测试记录")
    if make_reader.confirm:
        parser.add_argument(make_reader.confirm.flag, dest="confirmed", action="store_true", help=make_reader.confirm.help)
    arguments = parser.parse_args()
    reader = None
    try:
        config = load_json(arguments.config, "配置文件")
        config["folder"] = str(Path(arguments.config).resolve().parent)  # relative paths start at the configuration file
        profile = load_json(Path(config["folder"], config["profile"]), "设备 Profile")
        body = registration(profile, make_reader)
        api_key = os.environ.get("OUSIF_API_KEY", "")
        if not arguments.once and not api_key:
            raise ConfigError("没有设置环境变量 OUSIF_API_KEY。密钥不要写进配置文件")
        if not arguments.once and unfinished(profile):
            raise ConfigError(f"Profile 里还有没填的项目：{'、'.join(unfinished(profile))}")
        if make_reader.confirm and not arguments.confirmed:
            raise ConfigError(make_reader.confirm.refusal)
        reader = make_reader(config)
        reader.connect()
        if reader.simulated:
            print(f"注意：数据来自模拟的设备，不是真机。每一条状态都带有提醒 {SIMULATED}", file=sys.stderr)
        if arguments.once:
            state = current(reader)
            print(json.dumps(state, ensure_ascii=False, indent=2), flush=True)
            for line in remarks(state, profile) or ["状态字段与通用字段表和 Profile 一致"]:
                print(f"核对：{line}", file=sys.stderr)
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
