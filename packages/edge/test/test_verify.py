"""python3 -m unittest discover -s packages/edge/test"""
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import cli, scaffold, verify  # noqa: E402
from ousif_edge.testing import StubConnector  # noqa: E402

STAGE_0 = ["S0-01", "S0-02", "S0-03", "S0-04"]
STAGE_1 = ["S1-01", "S1-02", "S1-03", "S1-04", "S1-05", "S1-06", "S1-07", "S1-08", "S1-09", "S1-10"]


class VerifyTest(unittest.TestCase):
    """The self-check of stages 0 and 1 on a copy of the example rover, with a stand-in for the connector."""

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="ousif-verify-"))
        self.addCleanup(shutil.rmtree, self.folder, True)
        scaffold.example(self.folder)
        self.adapter = self.folder / "adapters/example"
        self.program, self.config = self.adapter / "edge/rover_readonly.py", self.adapter / "edge/config/rover.example.json"
        self.profile = self.adapter / "profiles/rover.device-profile.json"
        self.cable = self.adapter / "edge/fake_sdk/unplugged"  # while this file exists, the device of the test is disconnected
        self.stub = StubConnector()
        self.stub.offline_after_s = 0.5
        self.addCleanup(self.stub.close)
        self.edit(self.config, lambda config: config.update(connector_url=self.stub.url, report_interval_ms=50))
        # The reader runs in a process of its own and has to find this package there.
        environment = {"OUSIF_API_KEY": "lab-key", "PYTHONPATH": os.pathsep.join(filter(None, [str(EDGE), os.environ.get("PYTHONPATH")])), "PYTHONDONTWRITEBYTECODE": "1"}
        for name, value in environment.items():
            self.addCleanup(os.environ.__setitem__, name, os.environ[name]) if name in os.environ else self.addCleanup(os.environ.pop, name, None)
            os.environ[name] = value
        for name, value in (("measure_s", 1.0), ("online_within_s", 10.0), ("recover_within_s", 10.0)):  # a test does not wait two minutes for what never comes
            self.addCleanup(setattr, verify.Verification, name, getattr(verify.Verification, name))
            setattr(verify.Verification, name, value)
        self.addCleanup(setattr, verify, "REQUIRED_MINUTES", verify.REQUIRED_MINUTES)
        verify.REQUIRED_MINUTES = 0.01  # nor ten minutes for each run; one test below is about the real length
        self.asked: list[str] = []

    def edit(self, file: Path, change) -> None:
        value = json.loads(file.read_text(encoding="utf-8"))
        change(value)
        file.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")

    def a_device(self, notices_a_loss: bool = True, resumes: bool = True) -> None:
        """Turns the stand-in for the SDK into what the SDK of a vendor looks like to the agent: without the mark of a stand-in.

        Its connection is lost while the file `unplugged` exists. With `notices_a_loss=False` the SDK goes on answering
        with the last values, as a careless reader does. With `resumes=False` a connection that was lost once stays
        lost, and only a new connection reads again.
        """
        sdk = self.adapter / "edge/fake_sdk/example_sdk.py"
        text = sdk.read_text(encoding="utf-8").replace("SIMULATED = True", "SIMULATED = False")
        unplugged = '__import__("pathlib").Path(__file__).with_name("unplugged").exists()'
        if notices_a_loss:
            text = text.replace('        return STATE["connected"]', f"        return not {unplugged}" if resumes else
                                f'        self.lost = getattr(self, "lost", False) or {unplugged}\n        return not self.lost')
        self.assertNotIn("SIMULATED = True", text)
        self.assertEqual("unplugged" in text, notices_a_loss)
        sdk.write_text(text, encoding="utf-8")

    def change_the_reader(self, old: str, new: str) -> None:
        text = self.program.read_text(encoding="utf-8")
        self.assertEqual(text.count(old), 1, old)
        self.program.write_text(text.replace(old, new), encoding="utf-8")

    def person(self, message: str) -> bool:
        """The person at the device: pulls the cable when asked to, and plugs it in again."""
        self.asked.append(message)
        self.cable.touch() if "断开" in message else self.cable.unlink(missing_ok=True)
        return True

    def run_verify(self, stage: int = 1, ask=None, **options) -> tuple[int, dict, str]:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = verify.verify(self.program, self.config, stage, minutes=0.01, offline_within_s=3, report=self.folder / "report", poll_s=0.1,
                                 ask=ask or self.person, **options)
        return code, json.loads((self.folder / "report/report.json").read_text(encoding="utf-8")), output.getvalue()

    def results(self, report: dict) -> dict:
        return {check["id"]: check["result"] for check in report["checks"]}

    def failed(self, report: dict) -> list[str]:
        return [check["id"] for check in report["checks"] if check["result"] == "FAIL"]

    def test_a_device_passes_both_stages_and_the_report_leaves_to_people_what_a_program_cannot_see(self):
        self.a_device()
        code, report, output = self.run_verify(operators=["张三", "李四"], place="实验室 2")
        self.assertEqual(code, 0, output)
        self.assertEqual(list(self.results(report)), STAGE_0 + STAGE_1)
        self.assertEqual(set(self.results(report).values()), {"PASS"}, output)
        self.assertEqual((report["result"], report["source"], report["stage"], report["operators"], report["place"]), ("PASS", "DEVICE", 1, ["张三", "李四"], "实验室 2"))
        device = report["device"]
        self.assertEqual((device["device_id"], device["firmware_version"], device["vendor_sdk"], device["transport"], len(device["profile_digest"])),
                         ("example-rover-lab-01", "1.0.0", "example-rover-sdk 1.0.0", "VENDOR_SDK", 64))
        self.assertEqual((report["reader"]["program"], report["reader"]["source"], len(report["reader"]["sha256"])), ("rover_readonly.py", "example-rover-sdk", 64))
        self.assertEqual((report["connector"]["version"], report["connector"]["simulation_only"]), ("stub", False))
        self.assertEqual(report["reporting"]["interruptions"], 0)
        self.assertGreater(report["reporting"]["samples"], 3)
        self.assertLess(report["reporting"]["longest_pause_s"], 0.5)
        self.assertEqual([(item["id"], item["confirmed_by"]) for item in report["manual"]], [(f"M-0{number}", None) for number in range(7)], "nobody is named as having confirmed anything")
        self.assertEqual(sorted(file.name for file in (self.folder / "report").iterdir()), ["agent.log", "once.json", "report.json", "report.md", "samples.jsonl"])
        text = (self.folder / "report/report.md").read_text(encoding="utf-8")
        self.assertNotIn("演练", text.replace("这份报告只算演练", ""))
        self.assertEqual(report["rehearsal"], [])
        for expected in ("张三、李四", "实验室 2", "| S1-10 |", "| `battery_percent` | 82.0 |", "按下车身后部的红色急停按钮", "| 阶段 1 通过 / 不通过 | | | | |",
                         "| M-01 | 接在电脑上的是 Profile 里写的这台设备，不是模拟器，也不是回放的数据 | | |", "| M-04 | 发出停止指令和租约请求时，设备没有任何动作 | | |", "example-rover-sdk 1.0.0", "自动检查全部通过；结论由现场人员在最后一节确认"):
            self.assertIn(expected, text)
        asked = [(path.rsplit("/", 1)[1], body) for path, _key, body in self.stub.requests if not path.endswith(("telemetry", "devices"))]
        self.assertEqual([(kind, body["device_id"]) for kind, body in asked], [("tasks", "example-rover-lab-01"), ("leases", "example-rover-lab-01")])
        self.assertEqual(asked[0][1]["action"], "safety.stop")
        self.assertEqual([message.rsplit("。", 2)[-2] for message in self.asked], ["请安全负责人看着设备，准备好后按回车", "断开之后按回车", "接好之后按回车"],
                         "the person was asked to watch the device, to disconnect it and to connect it again")
        self.assertFalse(self.cable.exists())
        self.assertIn("还要由现场人员确认报告里的人工项目并签字", output)
        self.assertNotIn("lab-key", json.dumps(report) + text + (self.folder / "report/agent.log").read_text(encoding="utf-8"), "the access key is in no file of the report")

    def test_a_run_with_a_stand_in_is_a_rehearsal_and_says_so(self):
        code, report, output = self.run_verify()
        self.assertEqual(code, 3, output)
        results = self.results(report)
        self.assertEqual((report["result"], report["source"]), ("REHEARSAL", "SIMULATED"))
        self.assertEqual((results["S1-03"], results["S1-08"], results["S1-09"]), ("SIMULATED", "NOT_APPLICABLE", "NOT_APPLICABLE"))
        self.assertEqual({result for number, result in results.items() if number not in ("S1-03", "S1-08", "S1-09")}, {"PASS"})
        self.assertEqual(self.asked, [], "there is no cable to pull")
        self.assertEqual(report["rehearsal"], ["数据来自模拟的设备"])
        self.assertIn("但这只是演练（数据来自模拟的设备），不能作为真机通过阶段 1 的证据", output)
        text = (self.folder / "report/report.md").read_text(encoding="utf-8")
        self.assertIn("> **演练：数据来自模拟的设备。这份报告不能作为真机通过阶段 1 的证据。**", text)
        self.assertIn("自动检查全部通过，但这是演练", text)

    def test_a_run_shorter_than_the_ten_minutes_of_stage_1_is_a_rehearsal_even_with_a_device(self):
        self.a_device()
        verify.REQUIRED_MINUTES = 10
        code, report, output = self.run_verify()
        self.assertEqual((code, report["result"], report["source"], set(self.results(report).values())), (3, "REHEARSAL", "DEVICE", {"PASS"}), output)
        self.assertEqual(report["rehearsal"], ["持续上报只做 0.01 分钟，少于阶段 1 要求的 10 分钟"])
        self.assertIn("> **演练：持续上报只做 0.01 分钟，少于阶段 1 要求的 10 分钟。", (self.folder / "report/report.md").read_text(encoding="utf-8"))
        self.assertEqual(self.run_verify(stage=0)[0], 0, "the desk check has no minutes")

    def test_the_desk_check_stops_what_is_not_ready_before_anything_is_connected(self):
        self.edit(self.profile, lambda value: value["integration"].update(onsite_stop="TODO 现场怎么停"))
        code, report, output = self.run_verify()
        self.assertEqual((code, report["result"], self.failed(report)), (1, "FAIL", ["S0-03"]))
        self.assertEqual({self.results(report)[number] for number in STAGE_1}, {"NOT_RUN"})
        self.assertIn("integration.onsite_stop", output)
        self.assertIn("阶段 0 没有通过，阶段 1 不做", output)
        self.assertEqual(self.stub.requests, [], "nothing was sent to the connector")
        self.edit(self.profile, lambda value: (value["integration"].update(onsite_stop="按下车尾的急停按钮"), value.update(profile_id="example-other")))
        code, report, output = self.run_verify(stage=0)
        self.assertEqual((self.results(report), report["source"]), ({"S0-01": "PASS", "S0-02": "PASS", "S0-03": "PASS", "S0-04": "FAIL"}, None))
        self.assertIn("这份 Profile 的 profile_id 是 example-other，本程序只用于 example-rover", output)
        self.edit(self.profile, lambda value: value["security"].update(trust_state="SIMULATED_UNTRUSTED"))
        self.assertEqual(self.failed(self.run_verify(stage=0)[1]), ["S0-02"])
        self.profile.write_text("{", encoding="utf-8")
        self.assertEqual(self.failed(self.run_verify(stage=0)[1]), ["S0-01"])
        self.edit(self.config, lambda config: config.pop("profile"))
        self.assertIn("配置文件缺少 profile", self.run_verify(stage=0)[2])

    def test_the_desk_check_passes_without_a_device_and_asks_people_only_about_the_manual(self):
        self.stub.close()
        code, report, output = self.run_verify(stage=0)
        self.assertEqual((code, report["result"], list(self.results(report).values())), (0, "PASS", ["PASS"] * 4), output)
        self.assertEqual([item["id"] for item in report["manual"]], ["M-00"])
        self.assertIn("| 阶段 0 通过 / 不通过 | | | | |", (self.folder / "report/report.md").read_text(encoding="utf-8"))

    def test_a_reader_program_that_cannot_be_loaded_or_holds_no_single_reader_is_named(self):
        text = self.program.read_text(encoding="utf-8")
        self.program.write_text(text.replace("class RoverReader(Reader):", "class RoverReader(Reader:"), encoding="utf-8")
        code, report, output = self.run_verify(stage=0)
        self.assertEqual((code, self.failed(report)), (1, ["S0-04"]))
        self.assertIn("读取程序加载不了：SyntaxError", output)
        self.program.write_text(text + '\n\nclass Second(RoverReader):\n    profile_id = "example-second"\n', encoding="utf-8")
        self.assertIn("应当正好有一个写了 profile_id 的读取类，现在有 2 个", self.run_verify(stage=0)[2])
        self.program.unlink()
        self.assertIn("找不到读取程序", self.run_verify(stage=0)[2])

    def test_a_state_that_does_not_fit_the_profile_fails_the_first_reading(self):
        self.a_device()
        self.edit(self.profile, lambda value: value["capabilities"]["properties"].append("depth_m"))
        code, report, output = self.run_verify()
        self.assertEqual((code, self.failed(report), self.results(report)["S1-04"]), (1, ["S1-02"], "NOT_RUN"))
        self.assertIn("depth_m：Profile 里写了，这次没有读到", output)
        self.assertEqual(self.stub.paths(), [], "the agent was not started")

    def test_a_connector_that_is_not_ready_for_this_device_is_named(self):
        self.a_device()
        for change, message in ((dict(simulation_only=True), "只接模拟设备"), (dict(simulation_only=False, api_key="another"), "连接器不接受这个访问密钥")):
            vars(self.stub).update(change)
            code, report, output = self.run_verify()
            self.assertEqual((code, self.failed(report), self.results(report)["S1-02"]), (1, ["S1-01"], "NOT_RUN"), output)
            self.assertIn(message, output)
        self.stub.api_key = "lab-key"
        self.stub.devices["example-rover-lab-01"] = {"body": {"device_id": "example-rover-lab-01"}, "seen": 1e18, "state": {}}
        self.assertIn("连接器一直显示这台设备在线（等了 3 秒）：有别的边缘代理在为它上报", self.run_verify()[2])
        self.stub.devices["example-rover-lab-01"]["seen"] = __import__("time").monotonic()  # an agent that was stopped a moment ago
        self.assertEqual(self.failed(self.run_verify()[1]), [], "the device goes offline while the check waits")
        self.stub.devices.clear()
        self.edit(self.config, lambda config: config.update(connector_url="http://127.0.0.1:9"))
        self.assertIn("连不上连接器", self.run_verify()[2])
        self.edit(self.config, lambda config: config.update(connector_url="127.0.0.1"))
        self.assertIn("connector_url 写成 http://地址:端口", self.run_verify()[2])
        del os.environ["OUSIF_API_KEY"]
        code, report, output = self.run_verify()
        self.assertEqual((code, self.failed(report)), (1, ["S1-01"]))
        self.assertIn("没有设置环境变量 OUSIF_API_KEY", output)

    def test_a_connector_that_accepts_a_command_ends_the_run_at_once(self):
        self.a_device()
        self.stub.refuses = False
        code, report, output = self.run_verify()
        results = self.results(report)
        self.assertEqual((code, self.failed(report)), (1, ["S1-05", "S1-06"]), output)
        self.assertEqual((results["S1-07"], results["S1-08"], results["S1-09"], results["S1-10"]), ("NOT_RUN", "NOT_RUN", "NOT_RUN", "PASS"))
        self.assertIn("这台连接器不能接真机", output)
        self.assertEqual(len(self.asked), 1, "the person was asked to watch the device, and not to pull a cable")

    def test_an_agent_that_does_not_get_the_device_online_fails_with_its_last_words(self):
        self.a_device()
        verify.Verification.online_within_s = 1.0
        self.stub.answers = [409] * 1000  # the connector refuses whatever the agent sends
        code, report, output = self.run_verify()
        self.assertEqual((code, self.failed(report), self.results(report)["S1-10"]), (1, ["S1-04"], "NOT_RUN"), output)
        self.assertIn("1 秒内没有显示在线（没有登记）：", output)
        self.assertIn("问题：", output)

    def test_a_device_that_drops_out_during_the_run_fails_it(self):
        self.a_device()
        listed, looks = verify.Verification.listed, []

        def pull_the_cable_after_a_while(run):
            looks.append(1)
            if run.reporting == {} and len(looks) == 12:  # well into the minutes of reporting
                self.cable.touch()
            return listed(run)

        verify.Verification.listed = pull_the_cable_after_a_while
        self.addCleanup(setattr, verify.Verification, "listed", listed)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = verify.verify(self.program, self.config, minutes=0.05, offline_within_s=3, report=self.folder / "report", poll_s=0.1, ask=self.person)
        report = json.loads((self.folder / "report/report.json").read_text(encoding="utf-8"))
        self.assertEqual((code, self.failed(report), report["reporting"]["interruptions"]), (1, ["S1-07"], 1), output.getvalue())
        self.assertIn("连接器显示：离线", output.getvalue())

    def test_a_reader_that_goes_on_reporting_after_the_device_is_gone_fails_the_disconnection(self):
        self.a_device(notices_a_loss=False)
        code, report, output = self.run_verify()
        results = self.results(report)
        self.assertEqual((code, self.failed(report), results["S1-09"], results["S1-10"]), (1, ["S1-08"], "NOT_RUN", "PASS"), output)
        self.assertIn("仍然显示在线：读取程序没有发现设备已经断开", output)
        self.assertIn("请把设备接回", output)

    def test_a_reader_that_does_not_come_back_after_the_device_is_connected_again_fails(self):
        self.a_device(resumes=False)
        self.change_the_reader("    reconnect = True\n", "    reconnect = False\n")  # says that the SDK reconnects by itself, and this one does not
        verify.Verification.recover_within_s = 2.0
        code, report, output = self.run_verify()
        self.assertEqual((code, self.failed(report), self.results(report)["S1-10"]), (1, ["S1-09"], "PASS"), output)
        self.assertIn("2 秒内没有恢复在线", output)

    def test_a_reader_whose_connection_makes_the_device_react_gets_time_between_its_two_connections_and_need_not_come_back(self):
        """Such as a robot dog whose SDK takes the control away from the remote: a person has to confirm every connection."""
        self.a_device(resumes=False)
        self.change_the_reader("from ousif_edge import ConfigError, DeviceLost, ReadOnly, Reader, main", "from ousif_edge import Confirm, ConfigError, DeviceLost, ReadOnly, Reader, main")
        self.change_the_reader("    robot = None\n", '    confirm = Confirm("--rover-is-parked", "确认车已经停稳", "连接会接管这台车。请先停稳，再加上参数 --rover-is-parked")\n    robot = None\n')
        verify.Verification.recover_within_s = 2.0
        code, report, output = self.run_verify()
        self.assertEqual((code, self.failed(report), self.asked), (1, ["S1-02"], []), output)
        self.assertIn("请先停稳，再加上参数 --rover-is-parked", output)
        code, report, output = self.run_verify(extra=["--rover-is-parked"])
        self.assertEqual((code, report["result"], self.failed(report), self.results(report)["S1-09"]), (0, "PASS", [], "NOTED"), output)
        self.assertEqual(report["reader"]["confirm"], "--rover-is-parked")
        self.assertEqual(["再连接一次" in message for message in self.asked], [True, False, False, False], "first the pause between the reading and the reports")
        self.assertIn("记录  S1-09 接回设备后，不重启边缘代理就恢复在线：2 秒内没有恢复在线", output)
        self.assertIn("只作记录：这个读取程序每次连接都要现场确认，断线后按设计不自动重连", (self.folder / "report/report.md").read_text(encoding="utf-8"))

    def test_without_a_person_at_the_terminal_the_disconnection_is_not_passed(self):
        self.a_device()
        stdin, sys.stdin = sys.stdin, io.StringIO("")  # nobody there: the end of the input
        self.addCleanup(setattr, sys, "stdin", stdin)
        code, report, output = self.run_verify(ask=verify.at_terminal)
        results = self.results(report)
        self.assertEqual((code, self.failed(report), results["S1-09"], results["S1-10"]), (1, ["S1-08"], "NOT_RUN", "PASS"), output)
        self.assertIn("终端前没有人可以操作，断线测试没有做", output)

    def test_a_connector_that_shows_a_silent_device_online_fails(self):
        self.a_device()
        self.stub.offline_after_s = 60
        code, report, output = self.run_verify()
        self.assertEqual((code, self.failed(report)), (1, ["S1-08", "S1-10"]), output)
        self.assertIn("还有别的程序在为这台设备上报", output)

    def test_an_interrupted_run_stops_the_agent_and_still_writes_its_report(self):
        self.a_device()
        listed, looks = verify.Verification.listed, []

        def interrupt_after_a_while(run):
            looks.append(1)
            if len(looks) == 10:
                raise KeyboardInterrupt
            return listed(run)

        verify.Verification.listed = interrupt_after_a_while
        self.addCleanup(setattr, verify.Verification, "listed", listed)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = verify.verify(self.program, self.config, minutes=1, offline_within_s=3, report=self.folder / "report", poll_s=0.1, ask=self.person)
        report = json.loads((self.folder / "report/report.json").read_text(encoding="utf-8"))
        self.assertEqual((code, self.failed(report), self.results(report)["S1-10"]), (1, ["S1-07"], "NOT_RUN"), output.getvalue())
        self.assertIn("测试被人中断（Ctrl+C）", output.getvalue())
        verify.Verification.listed = listed
        run = verify.Verification(self.program, self.config, 1, 3, None, None, "", None, 0.1, None)
        run.device, run.connector = report["device"], verify.Connector(self.stub.url, "demo", "lab-key")
        self.assertIsNotNone(run.until("OFFLINE", 3), "the agent was stopped: the device is no longer shown online")

    def test_the_command_line_runs_the_desk_check_and_passes_arguments_on_to_the_reader(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = cli.main(["verify", str(self.program), "--config", str(self.config), "--stage", "0"])
        self.assertEqual((code, output.getvalue().count("通过  S0-")), (0, 4))
        options = []
        run = verify.verify
        verify.verify = lambda *arguments, **named: options.append((arguments, named)) or 0
        self.addCleanup(setattr, verify, "verify", run)
        cli.main(["verify", "reader.py", "--config", "c.json", "--minutes", "3", "--operator", "甲", "--", "--robot-is-lying-down"])
        self.assertEqual((options[0][0][2:4], options[0][1]["extra"], options[0][1]["operators"]), ((1, 3.0), ["--robot-is-lying-down"], ["甲"]))


if __name__ == "__main__":
    unittest.main()
