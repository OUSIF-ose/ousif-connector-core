"""python3 -m unittest discover -s adapters/agibot/edge/test"""
import importlib
import io
import json
import sys
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
EDGE = HERE.parent
sys.path[:0] = [str(EDGE), str(HERE / "fakes"), str(HERE / "fakes/ros")]

import d1_readonly  # noqa: E402
import mc_sdk_zsl_1_py as fake_sdk  # noqa: E402
import ousif_edge as edge  # noqa: E402
import rclpy as fake_ros  # noqa: E402
import x2_readonly  # noqa: E402

PROFILES = EDGE.parent / "profiles"
D1_CONFIG = {"d1": {"sdk_lib": "/nonexistent", "local_ip": "192.168.168.100", "robot_ip": "192.168.168.168", "connect_timeout_s": 0.3}}


def profile(name):
    return json.loads((PROFILES / f"{name}.device-profile.json").read_text(encoding="utf-8"))


class Stub:
    """A connector that keeps what it receives; `answers` overrides the status of the next requests."""

    def __init__(self):
        self.requests, self.answers = [], []
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                stub.requests.append((self.path, self.headers.get("X-API-Key"), body))
                status = stub.answers.pop(0) if stub.answers else 200
                text = json.dumps({"data": {}} if status < 400 else {"error": {"code": "TEST", "message": "测试"}}).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(text)))
                self.end_headers()
                self.wfile.write(text)

            def log_message(self, *_args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def paths(self):
        return [path.rsplit("/", 1)[1] for path, _key, _body in self.requests]


class EdgeTest(unittest.TestCase):
    def setUp(self):
        fake_sdk.STATE.update(connected=True, battery=76, mode=51)
        self.stub = Stub()
        self.addCleanup(self.stub.server.server_close)
        self.addCleanup(self.stub.server.shutdown)
        self.output = io.StringIO()
        silence = redirect_stdout(self.output)
        silence.__enter__()
        self.addCleanup(silence.__exit__, None, None, None)

    def agent(self, reader, name="d1-ultra", adapter="agibot-d1-ultra", **options):
        reader.connect()
        self.addCleanup(reader.close)
        return edge.Agent(edge.Connector(self.stub.url, "demo", "lab-key"), edge.registration(profile(name), adapter), reader, 0.01, **options)

    def test_d1_registers_as_a_physical_device_and_reports_its_state(self):
        agent = self.agent(d1_readonly.D1Reader(D1_CONFIG))
        self.assertEqual(agent.run(samples=3), 3)
        self.assertEqual(self.stub.paths(), ["devices", "telemetry", "telemetry", "telemetry"])
        self.assertTrue(all(key == "lab-key" for _path, key, _body in self.stub.requests))
        device, first = self.stub.requests[0][2], self.stub.requests[1][2]
        self.assertIs(device["simulation"], False)
        self.assertEqual(device["profile_digest"], edge.profile_digest(profile("d1-ultra")))
        self.assertEqual(first["payload"]["battery_percent"], 76)
        self.assertEqual(first["payload"]["control_mode_text"], "趴下")
        self.assertEqual(first["payload"]["warnings"], [])
        self.assertEqual([body["sequence"] for _path, _key, body in self.stub.requests[1:]], [1, 2, 3])
        self.assertEqual(len({body["message_id"] for _path, _key, body in self.stub.requests[1:]}), 3)

    def test_d1_motion_functions_cannot_be_reached(self):
        reader = d1_readonly.D1Reader(D1_CONFIG)
        reader.connect()
        for name in ("standUp", "lieDown", "passive", "move", "jump", "frontJump", "backflip", "shakeHand", "twoLegStand", "attitudeControl"):
            with self.assertRaises(AttributeError, msg=name):
                getattr(reader.robot, name)

    def test_d1_warns_about_a_low_battery_and_a_robot_that_does_not_lie_down(self):
        reader = d1_readonly.D1Reader(D1_CONFIG)
        reader.connect()
        fake_sdk.STATE.update(battery=20, mode=1)
        self.assertEqual(reader.read()["warnings"], ["LOW_BATTERY", "NOT_LYING_DOWN"])

    def test_a_lost_device_is_not_reported_with_old_values(self):
        agent = self.agent(d1_readonly.D1Reader(D1_CONFIG))
        agent.run(samples=1)
        fake_sdk.STATE["connected"] = False
        self.assertEqual(agent.run(samples=3), 0)
        self.assertEqual(self.stub.paths(), ["devices", "telemetry"])
        fake_sdk.STATE["connected"] = True
        self.assertEqual(agent.run(samples=1), 1)
        self.assertEqual(self.output.getvalue().count("读不到设备"), 1, "a problem is logged once, not once per interval")
        self.assertIn("已恢复", self.output.getvalue())

    def test_d1_without_a_connection_names_the_setting_to_check(self):
        fake_sdk.STATE["connected"] = False
        with self.assertRaisesRegex(edge.DeviceLost, "target_ip"):
            d1_readonly.D1Reader(D1_CONFIG).connect()

    def test_the_agent_survives_a_restarted_connector(self):
        agent = self.agent(d1_readonly.D1Reader(D1_CONFIG))
        agent.run(samples=1)
        self.stub.answers = [404]
        self.assertFalse(agent.step())
        self.assertTrue(agent.step())
        self.assertEqual(self.stub.paths(), ["devices", "telemetry", "telemetry", "devices", "telemetry"])
        agent.connector.base = "http://127.0.0.1:9/connector/v1/demo"
        self.assertFalse(agent.step())
        self.assertIn("连不上连接器", self.output.getvalue())

    def test_samples_are_recorded_even_when_the_connector_is_away(self):
        with tempfile.TemporaryDirectory() as folder:
            record = Path(folder) / "samples.jsonl"
            agent = self.agent(d1_readonly.D1Reader(D1_CONFIG), record=record)
            agent.connector.base = "http://127.0.0.1:9/connector/v1/demo"
            agent.run(samples=2)
            lines = [json.loads(line) for line in record.read_text(encoding="utf-8").splitlines()]
            self.assertEqual([line["payload"]["battery_percent"] for line in lines], [76, 76])

    def test_x2_reads_nested_fields_status_names_and_alerts(self):
        agent = self.agent(x2_readonly.X2Reader({"x2": {"max_age_s": 1, "connect_timeout_s": 1}}), "x2-ultra", "agibot-aimrt")
        self.assertEqual(agent.run(samples=1), 1)
        payload = self.stub.requests[1][2]["payload"]
        self.assertEqual((payload["battery_percent"], payload["battery_temperature_c"]), (88, 31.25))
        self.assertEqual((payload["system_mode"], payload["system_status"]), ("Business", "IN_READY"))
        self.assertEqual(payload["alert_codes"], ["A-052"])
        self.assertNotIn("unread_fields", payload)

    def test_x2_reports_a_message_that_differs_from_the_manual_instead_of_guessing(self):
        reader = x2_readonly.X2Reader({"x2": {"max_age_s": 1, "connect_timeout_s": 1}})
        reader.connect()
        self.addCleanup(reader.close)
        original = fake_ros.SAMPLES[x2_readonly.BATTERY]
        self.addCleanup(fake_ros.SAMPLES.__setitem__, x2_readonly.BATTERY, original)
        fake_ros.SAMPLES[x2_readonly.BATTERY] = fake_ros.Message(soc=88)
        state = reader.read()
        self.assertNotIn("battery_percent", state)
        self.assertIn("battery_remaining_capacity_percentage", state["unread_fields"])

    def test_x2_without_topics_names_them(self):
        original = fake_ros.TYPES.pop(x2_readonly.SYSTEM)
        self.addCleanup(fake_ros.TYPES.__setitem__, x2_readonly.SYSTEM, original)
        with self.assertRaisesRegex(edge.DeviceLost, "/aima/sm/system_state"):
            x2_readonly.X2Reader({"x2": {"connect_timeout_s": 0.2}}).connect()

    def test_only_the_profile_of_a_physical_device_for_this_adapter_is_accepted(self):
        simulated = profile("d1-ultra")
        simulated["security"]["trust_state"] = "SIMULATED_UNTRUSTED"
        with self.assertRaisesRegex(edge.ConfigError, "TEST_UNTRUSTED"):
            edge.registration(simulated, "agibot-d1-ultra")
        with self.assertRaisesRegex(edge.ConfigError, "只用于 agibot-aimrt"):
            edge.registration(profile("d1-ultra"), "agibot-aimrt")

    def test_d1_needs_the_confirmation_that_the_robot_lies_down(self):
        with self.assertRaisesRegex(edge.ConfigError, "--robot-is-lying-down"):
            d1_readonly.confirm(type("Arguments", (), {"robot_is_lying_down": False}))


if __name__ == "__main__":
    unittest.main()
