"""python3 -m unittest discover -s packages/edge/test"""
import array
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
EXAMPLE = EDGE / "ousif_edge/templates/adapters/example"
sys.path[:0] = [str(EDGE), str(EXAMPLE / "edge"), str(EXAMPLE / "edge/fake_sdk")]

import example_sdk as sdk  # noqa: E402
import ousif_edge as edge  # noqa: E402
from ousif_edge.testing import ReaderTest  # noqa: E402
from rover_readonly import RoverReader  # noqa: E402


class AgentTest(ReaderTest):
    adapter = EXAMPLE

    def setUp(self):
        super().setUp()
        self.addCleanup(sdk.STATE.update, dict(sdk.STATE))
        self.reader = RoverReader(self.config("rover"))

    def test_a_device_is_registered_once_as_physical_and_then_reported(self):
        agent = self.agent(self.reader, "rover")
        self.assertEqual(agent.run(samples=3), 3)
        self.assertEqual(self.stub.paths(), ["devices", "telemetry", "telemetry", "telemetry"])
        self.assertTrue(all(key == "lab-key" for _path, key, _body in self.stub.requests))
        device = self.stub.requests[0][2]
        self.assertIs(device["simulation"], False)
        self.assertEqual((device["vendor"], device["model"], device["device_class"]), ("EXAMPLE", "Rover", "UGV"))
        self.assertEqual(device["adapter_id"], "ousif-edge-readonly")
        self.assertEqual(device["profile_digest"], edge.profile_digest(self.profile("rover")))
        reports = [body for _path, _key, body in self.stub.requests[1:]]
        self.assertEqual([body["sequence"] for body in reports], [1, 2, 3])
        self.assertEqual(len({body["message_id"] for body in reports}), 3)

    def test_a_state_from_a_stand_in_is_marked_and_one_from_a_device_is_not(self):
        agent = self.agent(self.reader, "rover")
        self.assertTrue(self.reader.simulated, "the stand-in for the SDK says that it is one")
        sdk.STATE["battery"] = 0.1
        agent.run(samples=2)
        self.assertEqual([state["warnings"] for state in self.stub.states()], [["LOW_BATTERY", "SIMULATED_SOURCE"]] * 2)
        self.reader.simulated = False  # as with the SDK of a vendor, which has no such mark
        agent.run(samples=1)
        self.assertEqual(self.stub.states()[-1]["warnings"], ["LOW_BATTERY"])
        self.reader.read = lambda: {"battery_percent": 50.0}
        self.reader.simulated = True
        self.assertEqual(edge.current(self.reader), {"battery_percent": 50.0, "warnings": ["SIMULATED_SOURCE"]})

    def test_a_problem_is_logged_once_and_so_is_its_end(self):
        agent = self.agent(self.reader, "rover")
        agent.run(samples=1)
        sdk.STATE.update(connected=False, reachable=False)
        self.assertEqual(agent.run(samples=3), 0)
        sdk.STATE.update(connected=True, reachable=True)
        self.assertEqual(agent.run(samples=1), 1)
        self.assertEqual(self.output.getvalue().count("读不到设备"), 2)  # first "connection lost", then "no answer"
        self.assertEqual(self.output.getvalue().count("已恢复"), 1)

    def test_a_device_that_needs_a_person_to_connect_it_is_never_reconnected(self):
        agent = self.agent(self.reader, "rover")
        self.reader.confirm = edge.Confirm("--ready", "", "")
        sdk.STATE["connected"] = False
        agent.step()
        self.reader.connect = lambda: self.fail("connected without a person")
        self.assertFalse(agent.step())

    def test_an_error_inside_the_vendor_sdk_does_not_end_the_agent(self):
        agent = self.agent(self.reader, "rover")
        read = self.reader.read
        self.reader.read = lambda: 1 / 0
        self.assertFalse(agent.step())
        self.assertIn("ZeroDivisionError", self.output.getvalue())
        self.reader.read = read
        self.assertTrue(agent.step())

    def test_the_agent_survives_a_restarted_connector(self):
        agent = self.agent(self.reader, "rover")
        agent.run(samples=1)
        self.stub.answers = [404]
        self.assertFalse(agent.step())
        self.assertTrue(agent.step())
        self.assertEqual(self.stub.paths(), ["devices", "telemetry", "telemetry", "devices", "telemetry"])
        agent.connector.base = "http://127.0.0.1:9/connector/v1/demo"
        self.assertFalse(agent.step())
        self.assertIn("连不上连接器", self.output.getvalue())

    def test_the_agent_survives_a_reply_that_breaks_off(self):
        agent = self.agent(self.reader, "rover")
        agent.run(samples=1)
        for broken in ("garbage", "cut"):
            self.stub.answers = [broken]
            self.assertFalse(agent.step(), broken)
            self.assertTrue(agent.step(), broken)
        self.assertIn("连接器的回应不完整", self.output.getvalue())

    def test_an_address_of_the_connector_that_cannot_be_one_is_named(self):
        for wrong in ("127.0.0.1:18080", "http://127.0.0.1:port", "ftp://127.0.0.1", "http://", ""):
            with self.assertRaisesRegex(edge.ConfigError, "connector_url 写成", msg=wrong):
                edge.Connector(wrong, "demo", "lab-key")
        self.assertEqual(edge.Connector("https://lab.example:8443/", "demo", "k").base, "https://lab.example:8443/connector/v1/demo")

    def test_samples_are_recorded_even_when_the_connector_is_away(self):
        with tempfile.TemporaryDirectory() as folder:
            record = Path(folder) / "samples.jsonl"
            agent = self.agent(self.reader, "rover", record=record)
            agent.connector.base = "http://127.0.0.1:9/connector/v1/demo"
            agent.run(samples=2)
            lines = [json.loads(line) for line in record.read_text(encoding="utf-8").splitlines()]
            self.assertEqual([line["payload"]["battery_percent"] for line in lines], [82.0, 82.0])

    def test_only_the_profile_of_this_model_as_a_physical_device_is_accepted(self):
        for change, message in ((("security", "trust_state", "SIMULATED_UNTRUSTED"), "TEST_UNTRUSTED"),
                                (("interfaces", "adapter_id", "agibot-aimrt"), "只用于 ousif-edge-readonly"),
                                ((None, "profile_id", "acme-r2"), "只用于 example-rover")):
            profile = self.profile("rover")
            section, name, value = change
            (profile[section] if section else profile)[name] = value
            with self.assertRaisesRegex(edge.ConfigError, message):
                edge.registration(profile, self.reader)


class StateTest(unittest.TestCase):
    profile = edge.load_json(EXAMPLE / "profiles/rover.device-profile.json", "Profile")
    state = {"battery_percent": 82.0, "speed_m_s": 0.5, "position_m": [5.0, 0.0, 0.0], "rpy_rad": [0.0, 0.0, 1.5],
             "system_mode": "PATROL", "alert_codes": [], "example_tray_open": False, "warnings": []}

    def remarks(self, **changes):
        return "\n".join(edge.remarks({**self.state, **changes}, self.profile))

    def test_a_state_that_fits_has_no_remarks(self):
        self.assertEqual(self.remarks(), "")

    def test_wrong_units_types_and_names_are_explained(self):
        for changes, message in (({"battery_percent": 8200}, "不大于 100"), ({"battery_percent": "82%"}, "应为数字"),
                                 ({"rpy_rad": [0.0, 1.5]}, "应有 3 个值"), ({"position_m": [1, 2, "3"]}, "应为数字"),
                                 ({"charging": 1}, "应为 true 或 false"), ({"speed_m_s": -1}, "不小于 0"),
                                 ({"position": {"latitude": 22.5}}, "缺少 longitude"),
                                 ({"position": {"latitude": 113.9, "longitude": 22.5}}, "latitude 应不大于 90"),
                                 ({"batteryLevel": 82}, "改名为 example_batteryLevel"),
                                 ({"heading_deg": 90}, "Profile 的 capabilities.properties 没有写")):
            self.assertIn(message, self.remarks(**changes), changes)
        missing = {name: value for name, value in self.state.items() if name != "system_mode"}
        self.assertEqual(edge.remarks(missing, self.profile), ["system_mode：Profile 里写了，这次没有读到"])

    def test_unknown_values_are_left_out_and_named(self):
        tidy = edge.tidy({"battery_percent": 82.0, "rpy_rad": [0.0, float("nan"), 0.0], "position": {"latitude": float("inf")}})
        self.assertEqual(tidy, {"battery_percent": 82.0, "unread_fields": ["rpy_rad", "position"]})

    def test_arrays_of_a_vendor_sdk_become_plain_lists(self):
        self.assertEqual(edge.tidy({"rpy_rad": array.array("d", [0.0, 0.5, 1.0])}), {"rpy_rad": [0.0, 0.5, 1.0]})


class CommandLineTest(unittest.TestCase):
    def run_example(self, *arguments, config=EXAMPLE / "edge/config/rover.example.json"):
        return subprocess.run([sys.executable, EXAMPLE / "edge/rover_readonly.py", "--config", config, *arguments],
                              capture_output=True, encoding="utf-8", timeout=30, env={"PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONPATH": str(EDGE)})

    def test_reading_once_prints_the_state_and_checks_it(self):
        result = self.run_example("--once")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["battery_percent"], 82.0)
        self.assertEqual(json.loads(result.stdout)["warnings"], ["SIMULATED_SOURCE"])
        self.assertIn("与通用字段表和 Profile 一致", result.stderr)
        self.assertIn("数据来自模拟的设备，不是真机", result.stderr)

    def test_a_missing_key_or_setting_ends_with_code_2(self):
        result = self.run_example("--samples", "1")
        self.assertEqual((result.returncode, "OUSIF_API_KEY" in result.stderr), (2, True))
        with tempfile.TemporaryDirectory() as folder:
            for text, message in (("{}", "配置文件缺少 profile"), ('{"profile": "none.json"}', "找不到设备 Profile"), ("{,}", "第 1 行")):
                file = Path(folder) / "config.json"
                file.write_text(text, encoding="utf-8")
                result = self.run_example("--once", config=file)
                self.assertEqual((result.returncode, message in result.stderr), (2, True), result.stderr)


if __name__ == "__main__":
    unittest.main()
