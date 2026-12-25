"""The checks of test stages 0 and 1 for one device, and a report of what was found.

    ousif-edge verify adapters/acme/edge/r2_readonly.py --config /etc/ousif/r2.json

Stage 0, the desk check, needs neither the device nor a connector: the configuration, the Device Profile and the
reader program fit together and nothing is left to fill in.

Stage 1, the read-only link, runs the reader as the lab does. One reading is compared with the common state fields
and the Profile. Then the agent reports, and the connector has to show the device online as a read-only physical
device, refuse a stop command and a control lease, and keep showing the device online for ten minutes. A person then
disconnects the device and connects it again: the connector has to show it offline within twenty seconds and online
again without a restart of the agent. At the end the agent is stopped and the device has to be shown offline.

What a program cannot see stays open in the report: whether the device at the other end is the one in the Profile,
whether the values match it, and whether it stood still when the stop command was refused. The people on site confirm
that and sign. A run with a stand-in for the
device, or one that reports for less than the ten minutes of stage 1, is a rehearsal: its report says so in its first
line, its result is REHEARSAL, and it is no evidence that a device passed the stage.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import subprocess
import sys
import time
import types
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

from . import SIMULATED, ConfigError, Connector, __version__, load_json, profile_digest, registration, unfinished, utc_now
from .checks import schema

ISSUER = "ousif-edge-verify"  # the name under which the stop command and the lease are asked for
REQUIRED_MINUTES = 10  # of continuous reporting, in stage 1
WORDS = {"PASS": "通过", "FAIL": "没有通过", "NOT_RUN": "没有做", "SIMULATED": "演练", "NOT_APPLICABLE": "不适用", "NOTED": "记录"}
# What does not fail a run. SIMULATED and NOT_APPLICABLE occur only with a stand-in; NOTED is a finding that is no criterion.
COUNTS = ("PASS", "SIMULATED", "NOT_APPLICABLE", "NOTED")
SEEN = {"ONLINE": "在线", "OFFLINE": "离线", "MISSING": "没有登记", "NO_REPLY": "连接器没有回答"}
DESK = (("M-00", "型号手册里要确认的项目都有答案"),)
SITE = (("M-01", "接在电脑上的是 Profile 里写的这台设备，不是模拟器，也不是回放的数据"),
        ("M-02", "电量与设备上、厂商 APP 或遥控器显示的一致"), ("M-03", "模式或姿态与设备的实际情况一致"),
        ("M-04", "发出停止指令和租约请求时，设备没有任何动作"), ("M-05", "设备上的固件版本、SDK 版本与 Profile 里写的一致"),
        ("M-06", "测试期间安全负责人在场，现场停止方法可用"))
MARK = "OUSIF-READERS "
LOADER = f"""
import importlib.util, json, sys
from pathlib import Path
from ousif_edge import Reader
program = Path(sys.argv[1])
if sys.path and sys.path[0] == "":
    sys.path.pop(0)  # the folder a person happens to stand in is not where a program finds its modules
sys.path.insert(0, str(program.parent))  # as when the program itself is run
spec = importlib.util.spec_from_file_location("ousif_reader_program", program)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)
found = [item for item in vars(module).values()
         if isinstance(item, type) and issubclass(item, Reader) and item.__module__ == module.__name__ and item.profile_id]
print("\\n{MARK}" + json.dumps([[item.profile_id, item.adapter_id, item.source, item.confirm.flag if item.confirm else None] for item in found]))
"""


class Check:
    """One line of the report: what was expected and what was found."""

    def __init__(self, number: str, title: str, expected: str):
        self.number, self.title, self.expected = number, title, expected
        self.result, self.actual = "NOT_RUN", ""

    def settle(self, passed: bool, actual: str, result: str | None = None) -> bool:
        self.result, self.actual = result or ("PASS" if passed else "FAIL"), actual
        print(f"  {WORDS[self.result]}  {self.number} {self.title}：{actual}", flush=True)
        return passed

    def record(self) -> dict:
        return {"id": self.number, "title": self.title, "expected": self.expected, "result": self.result, "actual": self.actual}


def last_line(text: str) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else ""


def reader_facts(program: Path, environment: dict) -> dict:
    """What a reader program is for. Found out in a process of its own, so that the SDK of a vendor is not loaded into this one."""
    if not program.is_file():
        raise ConfigError(f"找不到读取程序：{program}")
    try:
        done = subprocess.run([sys.executable, "-c", LOADER, str(program)], capture_output=True, encoding="utf-8", errors="replace",
                              env=environment, stdin=subprocess.DEVNULL, timeout=120)
    except subprocess.TimeoutExpired:
        raise ConfigError("读取程序 120 秒没有加载完") from None
    line = next((line for line in reversed(done.stdout.splitlines()) if line.startswith(MARK)), None)
    if done.returncode or line is None:
        raise ConfigError("读取程序加载不了：" + (last_line(done.stderr) or f"退出码 {done.returncode}"))
    found = json.loads(line[len(MARK):])
    if len(found) != 1:
        raise ConfigError(f"{program.name} 里应当正好有一个写了 profile_id 的读取类，现在有 {len(found)} 个")
    return dict(zip(("profile_id", "adapter_id", "source", "confirm"), found[0]))


def call(connector: Connector, method: str, path: str, body: dict | None = None, root: bool = False) -> tuple[int, dict]:
    """(HTTP status, reply) of a request to the connector. Status 0 means that no usable reply came."""
    base = connector.base.split("/connector/v1/")[0] if root else connector.base
    request = urllib.request.Request(base + path, method=method, data=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                     headers={"Content-Type": "application/json", "X-API-Key": connector.api_key})
    try:
        with urllib.request.urlopen(request, timeout=connector.timeout_s) as response:
            reply = json.loads(response.read())
            return (response.status, reply) if isinstance(reply, dict) else (0, {})
    except urllib.error.HTTPError as error:
        try:
            reply = json.loads(error.read())
        except (OSError, ValueError):
            reply = {}
        return error.code, reply if isinstance(reply, dict) else {}
    except (OSError, ValueError) as error:  # refused, timed out, cut off, or not JSON
        return 0, {"error": {"code": "NO_REPLY", "message": str(getattr(error, "reason", error))}}


def code_of(reply: dict) -> str:
    error = reply.get("error")
    return str(error.get("code", "")) if isinstance(error, dict) else ""


def at_terminal(message: str) -> bool:
    """Tells the person at the device what to do and waits until they press Enter. False when nobody can answer."""
    print(message, flush=True)
    try:
        input()
    except EOFError:
        return False
    return True


def stop(process: subprocess.Popen) -> None:
    """Ends an agent the way systemd does, and makes sure that it is gone."""
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


class Verification:
    """One run of the checks for one device."""

    online_within_s = 60.0  # a device may take this long to send its first state, a vehicle of VDA 5050 up to 30 seconds
    recover_within_s = 120.0
    measure_s = 120.0  # how long a late change is waited for, to report how late it came

    def __init__(self, program: Path, config_file: Path, minutes: float, offline_within_s: float, report: Path | None,
                 operators: list[str] | None, place: str, extra: list[str] | None, poll_s: float, ask):
        self.program, self.config_file = Path(program).resolve(), Path(config_file).resolve()
        self.minutes, self.offline_within_s, self.poll_s = minutes, offline_within_s, poll_s
        self.report, self.operators, self.place, self.extra = report, list(operators or []), place, list(extra or [])
        self.ask = ask or at_terminal
        self.started = utc_now()
        self.checks: list[Check] = []
        self.config: dict = {}
        self.profile: dict = {}
        self.device: dict = {}
        self.reader: dict = {"program": self.program.name}
        self.connector_facts: dict = {}
        self.connector: Connector | None = None
        self.state: dict = {}
        self.source: str | None = None  # DEVICE or SIMULATED, once a state was read
        self.reporting: dict = {}
        self.folder: Path | None = Path(report) if report else None
        # The programs started here print Chinese; their output is read as UTF-8 whatever the console is.
        self.environment = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        self.command = [sys.executable, str(self.program), "--config", str(self.config_file), *self.extra]

    def add(self, number: str, title: str, expected: str) -> Check:
        self.checks.append(Check(number, title, expected))
        return self.checks[-1]

    # ---- stage 0

    def desk(self) -> bool:
        """Stage 0. Needs neither the device nor the connector. True if stage 1 may follow."""
        print("阶段 0：桌面核对", flush=True)
        files = self.add("S0-01", "配置文件和设备 Profile 能读取", "两个文件都是 JSON 对象，配置文件的 profile 指向设备 Profile")
        fits = self.add("S0-02", "设备 Profile 符合格式，登记的是只读测试的真机", "符合 device-profile.schema.json，security.trust_state 为 TEST_UNTRUSTED")
        filled = self.add("S0-03", "设备 Profile 里没有留着没填的项目", "没有以 TODO 开头的值")
        matches = self.add("S0-04", "读取程序和设备 Profile 是同一个型号的", "profile_id 和 interfaces.adapter_id 与读取程序相同")
        try:
            self.config = load_json(self.config_file, "配置文件")
            if not isinstance(self.config.get("profile"), str):
                raise ConfigError("配置文件缺少 profile（设备 Profile 的路径）")
            profile_file = Path(self.config_file.parent, self.config["profile"])
            self.profile = load_json(profile_file, "设备 Profile")
        except ConfigError as error:
            return files.settle(False, str(error))
        files.settle(True, f"{self.config_file.name}、{profile_file.name}")
        problems = schema("device-profile").problems(self.profile)
        if not problems and self.profile["security"]["trust_state"] != "TEST_UNTRUSTED":
            problems = [f"security.trust_state 是 {self.profile['security']['trust_state']}，真机须写 TEST_UNTRUSTED"]
        if not fits.settle(not problems, "；".join(problems[:5]) + (f" 等 {len(problems)} 处" if len(problems) > 5 else "") if problems else "符合"):
            return False
        device, interfaces, integration = self.profile["device"], self.profile["interfaces"], self.profile.get("integration", {})
        self.device = {
            "device_id": device["device_id"], "name": device["name"], "vendor": device["vendor"], "model": device["model"], "device_type": device["device_type"],
            "firmware_version": device["firmware_version"], "vendor_sdk": integration.get("vendor_sdk", ""), "transport": interfaces.get("transport", ""),
            # A password does not belong into a Profile; should an address carry one all the same, it does not get into the report.
            "endpoint": re.sub(r"(://)[^/@\s]+@", r"\1***@", str(interfaces.get("endpoint", ""))), "onsite_stop": integration.get("onsite_stop", ""),
            "profile_id": self.profile["profile_id"], "profile_version": self.profile["profile_version"], "profile_digest": profile_digest(self.profile),
        }
        open_items = unfinished(self.profile)
        filled.settle(not open_items, "还没有填：" + "、".join(open_items) if open_items else "都已填写")
        try:
            facts = reader_facts(self.program, self.environment)
            registration(self.profile, types.SimpleNamespace(**facts))
            # "confirm" is the argument that a person has to type because the device reacts to being connected, or None.
            self.reader.update(sha256=hashlib.sha256(self.program.read_bytes()).hexdigest(), source=facts["source"], adapter_id=facts["adapter_id"],
                               confirm=facts["confirm"])
            matches.settle(True, f"{facts['profile_id']}，{facts['adapter_id']}")
        except ConfigError as error:
            matches.settle(False, str(error))
        return all(check.result == "PASS" for check in self.checks)

    # ---- stage 1

    def listed(self) -> tuple[str, dict]:
        """How the connector shows the device (ONLINE, OFFLINE, MISSING or NO_REPLY) and the device as it lists it."""
        status, reply = call(self.connector, "GET", "/devices")
        devices = reply.get("data")
        if status != 200 or not isinstance(devices, list):
            return "NO_REPLY", {}
        device = next((item for item in devices if isinstance(item, dict) and item.get("device_id") == self.device["device_id"]), None)
        return (str(device.get("health", "MISSING")), device) if device else ("MISSING", {})

    def until(self, wanted: str, limit_s: float, agent: subprocess.Popen | None = None) -> float | None:
        """Seconds until the connector shows the device as wanted. None if it does not within the limit, or if the agent ends first."""
        begun = time.monotonic()
        while time.monotonic() - begun < limit_s:
            if self.listed()[0] == wanted:
                return time.monotonic() - begun
            if agent is not None and agent.poll() is not None:
                return None
            time.sleep(min(0.5, self.poll_s))
        return None

    def read_samples(self) -> dict:
        """How many states the agent has read so far and the longest pause between two of them."""
        record, moments = self.folder / "samples.jsonl", []
        for line in record.read_text(encoding="utf-8").splitlines() if record.is_file() else []:
            try:
                moments.append(datetime.fromisoformat(json.loads(line)["occurred_at"].replace("Z", "+00:00")))
            except (ValueError, KeyError, TypeError):  # a line that the agent was still writing
                continue
        pauses = [(later - earlier).total_seconds() for earlier, later in zip(moments, moments[1:])]
        return {"samples": len(moments), "longest_pause_s": round(max(pauses), 1) if pauses else None}

    def plan(self) -> list[Check]:
        """The checks of stage 1, in the order in which they are done. They are in the report even if the run does not get to them."""
        return [
            self.add("S1-01", "连接器可以访问、允许登记真机，这台设备此刻没有别的程序在上报", "/healthz 的 simulation_only 为 false；访问密钥有效；设备不在线"),
            self.add("S1-02", "读一次设备状态，名称、单位和 Profile 都对得上", "读取成功；核对没有提示"),
            # A program can tell the stand-ins of this package, which say what they are. Whether the device is the one in the Profile is M-01.
            self.add("S1-03", "读到的不是包里自带的模拟设备", f"状态里没有提醒 {SIMULATED}；有的话，这份报告只算演练"),
            self.add("S1-04", "开始上报后，连接器显示设备在线，登记为只读的真机",
                     f"{self.online_within_s:g} 秒内显示在线；simulation 为 false，access 为 READ_ONLY，Profile 摘要与桌面核对的相同"),
            self.add("S1-05", "停止指令被拒绝", "POST /tasks 返回 409 LIVE_CONTROL_UNAVAILABLE"),
            self.add("S1-06", "控制租约被拒绝", "POST /leases 返回 409 LIVE_CONTROL_UNAVAILABLE"),
            self.add("S1-07", f"持续上报 {self.minutes:g} 分钟，连接器一直显示设备在线", "没有一次显示离线，边缘代理没有退出"),
            self.add("S1-08", "断开设备后，连接器显示设备离线", f"{self.offline_within_s:g} 秒内显示离线"),
            self.add("S1-09", "接回设备后，不重启边缘代理就恢复在线",
                     "只作记录：这个读取程序每次连接都要现场确认，断线后按设计不自动重连" if self.reader.get("confirm") else f"{self.recover_within_s:g} 秒内重新显示在线"),
            self.add("S1-10", "停止边缘代理后，连接器显示设备离线", f"{self.offline_within_s:g} 秒内显示离线"),
        ]

    def link(self, checks: list[Check]) -> None:
        """Stage 1. Needs the device, the connector of the lab, and for a device a person who disconnects it."""
        print("阶段 1：只读连通", flush=True)
        ready, once, real, online, refused, lease, steady, unplugged, recovered, stopped = checks
        device_id = self.device["device_id"]

        api_key = os.environ.get("OUSIF_API_KEY", "")
        if not api_key:
            ready.settle(False, "没有设置环境变量 OUSIF_API_KEY。密钥不要写进配置文件")
            return
        try:
            if "connector_url" not in self.config:
                raise ConfigError("配置文件缺少 connector_url")
            self.connector = Connector(self.config["connector_url"], self.config.get("tenant", "demo"), api_key)
        except ConfigError as error:
            ready.settle(False, str(error))
            return
        status, reply = call(self.connector, "GET", "/healthz", root=True)
        self.connector_facts = {"url": self.config["connector_url"], "tenant": self.config.get("tenant", "demo"), "version": reply.get("version"),
                                "simulation_only": reply.get("simulation_only")}
        allows = status == 200 and reply.get("simulation_only") is False
        opened = call(self.connector, "GET", "/devices")[0] if allows else 0
        before = self.listed()[0] if opened == 200 else ""
        if before == "ONLINE" and self.until("OFFLINE", self.offline_within_s) is not None:  # an agent that was stopped a moment ago
            before = "OFFLINE"
        if not ready.settle(before in ("OFFLINE", "MISSING"),
                            f"连不上连接器，核对 connector_url：{reply.get('error', {}).get('message', '')}" if status == 0
                            else f"连接器的 /healthz 返回 {status}" if status != 200
                            else "这台连接器只接模拟设备（simulation_only 不是 false），真机要用实验室里允许真机的连接器" if not allows
                            else "连接器不接受这个访问密钥" if opened in (401, 403)
                            else f"设备列表读不出来（返回 {opened}），核对配置文件里的 tenant" if before not in SEEN or before == "NO_REPLY"
                            else f"连接器一直显示这台设备在线（等了 {self.offline_within_s:g} 秒）：有别的边缘代理在为它上报，先停掉它，再运行自检" if before == "ONLINE"
                            else f"版本 {reply.get('version')}；设备{SEEN[before]}"):
            return

        if self.folder is None:
            self.folder = Path.cwd() / f"ousif-verify-{device_id}-{time.strftime('%Y%m%d-%H%M%S')}"
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            raise ConfigError(f"报告的文件夹建不了：{error}。用 --report 指定一个可以写的文件夹") from None
        try:
            first = subprocess.run([*self.command, "--once"], capture_output=True, encoding="utf-8", errors="replace", env=self.environment,
                                   stdin=subprocess.DEVNULL, timeout=180)
            printed, said, exit_code = first.stdout, first.stderr, first.returncode
        except subprocess.TimeoutExpired:
            printed, said, exit_code = "", "180 秒没有读到状态", 1
        try:
            state = json.loads(printed) if exit_code == 0 else {}
        except ValueError:
            state = {}
        self.state = state if isinstance(state, dict) else {}
        (self.folder / "once.json").write_text(json.dumps(self.state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        notes = [line.split("核对：", 1)[1] for line in said.splitlines() if line.startswith("核对：")]
        agrees = notes == ["状态字段与通用字段表和 Profile 一致"]
        read = once.settle(bool(self.state) and agrees,
                           "读到 " + "、".join(name for name in self.state if name not in ("warnings", "unread_fields")) if self.state and agrees
                           else "；".join(notes) if self.state else last_line(said) or f"退出码 {exit_code}")
        if self.state:
            warnings = self.state.get("warnings")
            self.source = "SIMULATED" if isinstance(warnings, list) and SIMULATED in warnings else "DEVICE"
            real.settle(True, "来自模拟的设备（配置里 simulate 为 true，或读取程序用的是模拟的 SDK）" if self.source == "SIMULATED" else "没有这个提醒",
                        "SIMULATED" if self.source == "SIMULATED" else "PASS")
        if not read:
            return
        if self.reader.get("confirm") and self.source == "DEVICE":  # the device reacted to the reading and will react to the next connection
            self.ask(f"  这个读取程序每次连接，设备都会有反应（所以要加参数 {self.reader['confirm']}）。刚才读了一次，下面还要再连接一次开始上报。\n"
                     "  请按型号手册让设备恢复原样，再次确认开始前的事项，然后按回车。")

        record = self.folder / "samples.jsonl"
        record.unlink(missing_ok=True)
        # The output goes to a file: a talkative SDK cannot fill a pipe and stall the agent, and the log is kept with the report.
        with (self.folder / "agent.log").open("w", encoding="utf-8") as log:
            agent = subprocess.Popen([*self.command, "--record", str(record)], stdout=log, stderr=subprocess.STDOUT, env=self.environment, stdin=subprocess.DEVNULL)
            came, interrupted = None, False
            try:
                came = self.until("ONLINE", self.online_within_s, agent)
                seen, device = self.listed()
                as_registered = (device.get("simulation"), device.get("access"), device.get("profile_digest")) == (False, "READ_ONLY", self.device["profile_digest"])
                if not online.settle(came is not None and as_registered,
                                     f"{came:.0f} 秒后显示在线；只读的真机，Profile 摘要相同" if came is not None and as_registered
                                     else f"连接器登记的是 simulation={device.get('simulation')}、access={device.get('access')}、"
                                          f"Profile 摘要{'相同' if device.get('profile_digest') == self.device['profile_digest'] else '不同'}" if came is not None
                                     else f"边缘代理退出了，退出码 {agent.returncode}：{self.log_tail()}" if agent.poll() is not None
                                     else f"{self.online_within_s:g} 秒内没有显示在线（{SEEN.get(seen, seen)}）：{self.log_tail()}"):
                    if came is None:
                        return
                if self.source == "DEVICE":  # only a person sees whether the device stays still; the requests wait until someone watches
                    self.ask("  下面向连接器发出停止指令和租约请求，连接器应当拒绝，设备不应有任何动作。请安全负责人看着设备，准备好后按回车。")
                answers = []
                for check, path, body in ((refused, "/tasks", {"device_id": device_id, "action": "safety.stop", "issuer": ISSUER}),
                                          (lease, "/leases", {"device_id": device_id, "owner": ISSUER, "ttl_seconds": 5})):
                    status, reply = call(self.connector, "POST", path, body)
                    answers.append(check.settle((status, code_of(reply)) == (409, "LIVE_CONTROL_UNAVAILABLE"),
                                                f"返回 {status} {code_of(reply)}".strip() if status else "连接器没有回答"))
                if not all(answers):
                    print("  连接器没有拒绝控制请求：这台连接器不能接真机。现在停止上报。", flush=True)
                    return
                if not self.keep_reporting(agent, steady) and agent.poll() is not None:
                    return
                self.disconnect(agent, unplugged, recovered)
            except KeyboardInterrupt:
                interrupted = True
                raise
            finally:
                ended_by_itself = agent.poll() is not None
                stop(agent)
                if self.reader.get("confirm") and self.source == "DEVICE":
                    print("  边缘代理已经停止。请按型号手册让设备恢复原样。", flush=True)
                # Whatever happened above, the run does not end before it is known that the device is no longer shown online.
                if came is not None and not interrupted:
                    if ended_by_itself:
                        stopped.settle(False, f"边缘代理在这之前已经自己退出了，退出码 {agent.returncode}，无法计时")
                    else:
                        took = self.until("OFFLINE", self.offline_within_s + self.measure_s)
                        stopped.settle(took is not None and took <= self.offline_within_s, f"{took:.0f} 秒后显示离线" if took is not None
                                       else f"{self.offline_within_s + self.measure_s:g} 秒后仍然显示在线：还有别的程序在为这台设备上报")

    def log_tail(self) -> str:
        """The last line the agent wrote, for a failure that only the agent can explain."""
        try:
            return last_line((self.folder / "agent.log").read_text(encoding="utf-8", errors="replace")) or "边缘代理没有输出"
        except OSError:
            return "边缘代理没有输出"

    def keep_reporting(self, agent: subprocess.Popen, steady: Check) -> bool:
        """The agent reports for the set time; the connector has to show the device online at every look."""
        begun_at, begun = utc_now(), time.monotonic()
        end = begun + self.minutes * 60
        looks = drops = 0
        was_online, told = True, begun
        while time.monotonic() < end and agent.poll() is None:
            time.sleep(min(self.poll_s, max(0.05, end - time.monotonic())))
            seen = self.listed()[0]
            looks += 1
            if was_online and seen != "ONLINE":
                drops += 1
                print(f"    {utc_now()} 连接器显示：{SEEN.get(seen, seen)}", flush=True)
            was_online = seen == "ONLINE"
            if time.monotonic() - told >= 60 and time.monotonic() < end:
                told = time.monotonic()
                print(f"    已经上报 {(told - begun) / 60:.0f} 分钟，共 {self.minutes:g} 分钟", flush=True)
        self.reporting = {"started_at": begun_at, "finished_at": utc_now(), "looks": looks, "interruptions": drops, **self.read_samples()}
        pause = self.reporting["longest_pause_s"]
        return steady.settle(not drops and was_online and agent.poll() is None,
                             f"边缘代理中途退出，退出码 {agent.returncode}：{self.log_tail()}" if agent.poll() is not None
                             else f"{begun_at} 至 {self.reporting['finished_at']}；查看 {looks} 次，中断 {drops} 次；读到 {self.reporting['samples']} 条状态"
                                  + (f"，两条之间最长 {pause:g} 秒" if pause is not None else ""))

    def disconnect(self, agent: subprocess.Popen, unplugged: Check, recovered: Check) -> None:
        """A person disconnects the device and connects it again. Only this shows that the reader itself notices a lost device."""
        if self.source == "SIMULATED":
            for check in (unplugged, recovered):
                check.settle(True, "模拟的设备没有可以断开的连接", "NOT_APPLICABLE")
            return
        if not self.ask("  现在请断开设备和这台电脑之间的连接（拔掉网线，或关闭设备的网络）。断开之后按回车。"):
            unplugged.settle(False, "终端前没有人可以操作，断线测试没有做")
            return
        took = self.until("OFFLINE", self.offline_within_s + self.measure_s, agent)
        unplugged.settle(took is not None and took <= self.offline_within_s,
                         f"{took:.0f} 秒后显示离线" if took is not None
                         else f"边缘代理退出了，退出码 {agent.returncode}：{self.log_tail()}" if agent.poll() is not None
                         else f"{self.offline_within_s + self.measure_s:g} 秒后仍然显示在线：读取程序没有发现设备已经断开")
        if took is None:
            print("  请把设备接回。", flush=True)
            return
        if not self.ask("  现在请接回。接好之后按回车。"):
            recovered.settle(False, "终端前没有人可以操作，恢复测试没有做")
            return
        took = self.until("ONLINE", self.recover_within_s, agent)
        recovered.settle(took is not None, f"{took:.0f} 秒后重新显示在线" if took is not None
                         else f"边缘代理退出了，退出码 {agent.returncode}：{self.log_tail()}" if agent.poll() is not None
                         else f"{self.recover_within_s:g} 秒内没有恢复在线：{self.log_tail()}",
                         "NOTED" if self.reader.get("confirm") else None)

    def interrupted(self) -> None:
        """Ctrl+C: the check that was being done has failed, and the report says why."""
        check = next((check for check in self.checks if check.result == "NOT_RUN"), None)
        if check:
            check.settle(False, "测试被人中断（Ctrl+C）")

    # ---- the report

    def summary(self, stage: int) -> dict:
        passed = all(check.result in COUNTS for check in self.checks)
        rehearsal = (["数据来自模拟的设备"] if self.source == "SIMULATED" else []) + (
            [f"持续上报只做 {self.minutes:g} 分钟，少于阶段 1 要求的 {REQUIRED_MINUTES} 分钟"] if stage >= 1 and self.minutes < REQUIRED_MINUTES else [])
        return {
            "report_version": "1.0", "stage": stage,
            # PASS needs a device and the full time. Otherwise the best result is REHEARSAL, which is no evidence that a device passed the stage.
            "result": "FAIL" if not passed else "REHEARSAL" if rehearsal else "PASS", "rehearsal": rehearsal,
            "source": self.source, "started_at": self.started, "finished_at": utc_now(), "place": self.place, "operators": self.operators,
            "tool": {"name": "ousif-edge", "version": __version__, "python": platform.python_version(), "platform": platform.platform()},
            "parameters": {"minutes": self.minutes, "offline_within_s": self.offline_within_s, "online_within_s": self.online_within_s,
                           "recover_within_s": self.recover_within_s, "reader_arguments": self.extra},
            "device": self.device, "reader": self.reader, "connector": self.connector_facts, "reporting": self.reporting,
            "checks": [check.record() for check in self.checks],
            "manual": [{"id": number, "title": title, "confirmed_by": None} for number, title in DESK + (SITE if stage >= 1 else ())],
        }


def verify(program: Path, config_file: Path, stage: int = 1, minutes: float = 10, offline_within_s: float = 20, report: Path | None = None,
           operators: list[str] | None = None, place: str = "", extra: list[str] | None = None, poll_s: float = 2.0, ask=None) -> int:
    """Runs the checks and writes report.json and report.md.

    Returns 0 if every automatic check passed with a device, 3 if every one passed with a stand-in for the device
    (a rehearsal), and 1 otherwise. `ask` shows a request to the person at the device and returns True when it is done.
    """
    run = Verification(program, config_file, minutes, offline_within_s, report, operators, place, extra, poll_s, ask)
    try:
        ready = run.desk()
        if stage >= 1:
            checks = run.plan()
            if ready:
                run.link(checks)
            else:
                print("阶段 0 没有通过，阶段 1 不做。", flush=True)
    except KeyboardInterrupt:
        run.interrupted()
    summary = run.summary(stage)
    if run.folder is not None:
        run.folder.mkdir(parents=True, exist_ok=True)
        (run.folder / "report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        (run.folder / "report.md").write_text(markdown(summary, run.state), encoding="utf-8", newline="\n")
        print(f"报告：{run.folder / 'report.md'}", flush=True)
    failed = [check.number for check in run.checks if check.result not in COUNTS]
    print({"PASS": "自动检查全部通过。" + ("还要由现场人员确认报告里的人工项目并签字。" if stage >= 1 else "还要由人核对型号手册里要确认的项目。"),
           "REHEARSAL": f"自动检查全部通过，但这只是演练（{'；'.join(summary['rehearsal'])}），不能作为真机通过阶段 1 的证据。",
           "FAIL": f"没有通过：{'、'.join(failed)}"}[summary["result"]], flush=True)
    return {"PASS": 0, "REHEARSAL": 3, "FAIL": 1}[summary["result"]]


def cell(value) -> str:
    """A value as the cell of a Markdown table."""
    return str(value).replace("|", "\\|").replace("\n", " ")


def markdown(summary: dict, state: dict) -> str:
    """The report for people: the rows of the test record in the manual of a model, filled in as far as a program can."""
    device, reader, connector, stage = summary["device"], summary["reader"], summary["connector"], summary["stage"]
    marks = {**WORDS, "FAIL": "**没有通过**"}
    verdict = {"PASS": "自动检查全部通过", "REHEARSAL": "自动检查全部通过，但这是演练", "FAIL": "自动检查**没有全部通过**"}[summary["result"]]
    lines = [f"# 设备接入自检报告：{device.get('name', '')}", ""]
    if summary["rehearsal"]:
        lines += [f"> **演练：{'；'.join(summary['rehearsal'])}。这份报告不能作为真机通过阶段 1 的证据。**", ""]
    lines += [f"> 由 `ousif-edge verify` {summary['tool']['version']} 生成，做到阶段 {stage}。{verdict}；结论由现场人员在最后一节确认。", "",
              "## 设备和环境", "", "| 项目 | 记录 |", "| --- | --- |",
              f"| 时间（UTC） | {summary['started_at']} 至 {summary['finished_at']} |",
              f"| 地点 | {cell(summary['place'])} |",
              f"| 操作人员 | {cell('、'.join(summary['operators']))} |",
              f"| 型号、设备编号 | {cell(device.get('vendor', ''))} {cell(device.get('model', ''))}（{device.get('device_type', '')}），`{device.get('device_id', '')}` |",
              f"| 固件版本、SDK 版本（Profile 里写的） | {cell(device.get('firmware_version', ''))}；{cell(device.get('vendor_sdk', ''))} |",
              f"| 连接方式、设备地址（Profile 里写的） | {device.get('transport', '')}；`{cell(device.get('endpoint', ''))}` |",
              f"| 设备 Profile | `{device.get('profile_id', '')}` {device.get('profile_version', '')}，SHA-256 `{device.get('profile_digest', '')}` |",
              f"| 读取程序 | `{reader.get('program', '')}`，接口 {cell(reader.get('source', ''))}，SHA-256 `{reader.get('sha256', '')}` |",
              f"| 连接器 | {cell(connector.get('url', ''))}，版本 {connector.get('version', '')} |",
              f"| 自检工具 | ousif-edge {summary['tool']['version']}，Python {summary['tool']['python']}，{summary['tool']['platform']} |", "",
              "## 自动检查", "", "| 编号 | 检查 | 通过标准 | 结果 | 实际情况 |", "| --- | --- | --- | --- | --- |"]
    lines += [f"| {check['id']} | {check['title']} | {check['expected']} | {marks[check['result']]} | {cell(check['actual'])} |" for check in summary["checks"]]
    if state:
        lines += ["", "## 读到的状态", "", "读一次时得到的值，用来和设备上、厂商 APP 或遥控器显示的对比。", "", "| 状态 | 值 |", "| --- | --- |"]
        lines += [f"| `{name}` | {cell(json.dumps(value, ensure_ascii=False))} |" for name, value in state.items()]
    lines += ["", "## 人工确认和结论", "", "下面几项程序看不到，由现场人员确认后填写。", "", "| 编号 | 项目 | 确认人 | 实际情况 |", "| --- | --- | --- | --- |"]
    lines += [f"| {item['id']} | {item['title']} | | |" for item in summary["manual"]]
    if stage >= 1:
        lines += ["", f"现场停止方法（Profile 里写的）：{device.get('onsite_stop', '')}"]
    lines += ["", "与型号手册不一致的地方：", "", "| 结论 | 硬件工程师 | 部署工程师 | 安全负责人 | 日期 |", "| --- | --- | --- | --- | --- |", f"| 阶段 {stage} 通过 / 不通过 | | | | |"]
    return "\n".join(lines) + "\n"
