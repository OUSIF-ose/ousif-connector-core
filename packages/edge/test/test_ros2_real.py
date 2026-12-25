"""The ROS 2 reader in a real ROS 2 environment: rclpy, real messages and the middleware, with a robot made of a node.

Skipped where rclpy cannot be imported, so `npm test` does not need ROS 2. To run it:

    source /opt/ros/humble/setup.bash
    python3 -m unittest packages/edge/test/test_ros2_real.py
"""
import importlib.util
import json
import os
import random
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import ConfigError, DeviceLost, scaffold  # noqa: E402
from ousif_edge.protocols.ros2 import Ros2Reader  # noqa: E402
from ousif_edge.testing import StubConnector  # noqa: E402

TOPICS = {"battery": "/battery_state", "odometry": "/odom", "fix": "/fix", "joints": "/joint_states", "diagnostics": "/diagnostics", "emergency_stop": "/emergency_stop"}


class Robot(Ros2Reader):
    profile_id = "acme-m1"
    settings_key = "m1"


@unittest.skipUnless(importlib.util.find_spec("rclpy"), "needs a ROS 2 environment: source its setup.bash first")
class RealRos2Test(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # A domain of its own on this computer only, so that robots in the same network are neither read nor disturbed.
        cls.environment = {"ROS_DOMAIN_ID": str(random.randint(1, 100)), "ROS_LOCALHOST_ONLY": "1", "ROS_AUTOMATIC_DISCOVERY_RANGE": "LOCALHOST"}
        os.environ.update(cls.environment)

    def robot(self, *arguments) -> subprocess.Popen:
        process = subprocess.Popen([sys.executable, str(EDGE / "test/ros2_robot.py"), *arguments], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        self.addCleanup(self.cut_power, process)
        return process

    def cut_power(self, process: subprocess.Popen) -> None:
        """Ends the robot without a goodbye, as a power cut does."""
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()

    def reader(self, **settings) -> Robot:
        reader = Robot({"m1": {"topics": dict(TOPICS), "connect_timeout_s": 20, **settings}})
        self.addCleanup(reader.close)
        reader.connect()
        return reader

    def test_the_state_of_a_robot_is_read_with_the_common_names_and_units(self):
        self.robot("--no-temperature")
        reader = self.reader(joints=["shoulder", "elbow", "wrist"])
        self.assertFalse(reader.simulated)
        state = reader.read()
        self.assertEqual((state["battery_voltage_v"], state["battery_current_a"], state["battery_percent"], state["charging"]), (47.6, -3.25, 71.0, False))
        self.assertTrue(state["battery_temperature_c"] != state["battery_temperature_c"], "not measured: the message carries NaN, which the agent leaves out")
        self.assertEqual((state["position_m"], state["rpy_rad"], state["body_velocity_m_s"], state["speed_m_s"]), ([1.5, -2.25, 0.0], [0.0, 0.0, 0.4], [0.3, 0.4, 0.0], 0.5))
        self.assertEqual((state["position"], state["acme_ellipsoid_altitude_m"]), ({"latitude": 22.5431, "longitude": 113.953}, 41.7))
        self.assertEqual(state["joint_positions_rad"], [0.3, -0.2, 0.1], "in the order of the configuration, not of the message")
        self.assertEqual((state["alert_codes"], state["warnings"], state["emergency_stop"]), (["base/motor_right"], ["DIAGNOSTICS_STALE"], False))
        self.assertNotIn("unread_fields", state, "reliable and best-effort publishers are both received, and the slow topics were waited for")

    def test_a_value_that_was_published_once_before_the_reader_came_is_received_and_stays_current(self):
        self.robot("--stopped")
        reader = self.reader(max_age_s=2)
        self.assertEqual(reader.kept, {"emergency_stop"})
        self.assertIs(reader.read()["emergency_stop"], True)
        time.sleep(3)
        state = reader.read()
        self.assertEqual((state["emergency_stop"], "/emergency_stop" in state.get("unread_fields", [])), (True, False))

    def test_a_robot_whose_power_is_cut_is_lost_within_seconds_and_found_again(self):
        first = self.robot()
        reader = self.reader(max_age_s=2)
        reader.read()
        self.cut_power(first)
        started = time.monotonic()
        while True:  # the network lists the publishers of the dead robot for many seconds more; that must not count
            try:
                reader.read()
            except DeviceLost as lost:
                self.assertIn("/battery_state", str(lost))
                break
            self.assertLess(time.monotonic() - started, 8, "still reported as alive")
            time.sleep(0.3)
        self.robot()
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            try:
                if "battery_voltage_v" in reader.read():
                    return
            except DeviceLost:
                pass
            time.sleep(0.3)
        self.fail("the robot was not found again")

    def test_a_topic_of_another_type_and_a_missing_topic_are_named(self):
        self.robot()
        for topics, error, message in (({"battery": "/odom"}, ConfigError, "话题 /odom 的类型是 nav_msgs/msg/Odometry，battery 需要 sensor_msgs/msg/BatteryState"),
                                       ({"battery": "/battery_state", "odometry": "/no_such_topic"}, DeviceLost, "没有发现话题 /no_such_topic")):
            reader = Robot({"m1": {"topics": topics, "connect_timeout_s": 6}})
            self.addCleanup(reader.close)
            with self.assertRaisesRegex(error, message):
                reader.connect()
            reader.close()

    def test_the_agent_reports_to_a_connector_and_ends_cleanly_on_a_signal(self):
        self.robot()
        folder = Path(tempfile.mkdtemp(prefix="ousif-ros2-"))
        self.addCleanup(shutil.rmtree, folder, True)
        scaffold.example(folder)
        stub = StubConnector()
        self.addCleanup(stub.close)
        file = folder / "adapters/example/edge/config/helper.example.json"
        config = json.loads(file.read_text(encoding="utf-8"))
        config.update(connector_url=stub.url, report_interval_ms=200)
        config["helper"].update(simulate=False, joints=["shoulder", "elbow", "wrist"])
        file.write_text(json.dumps(config), encoding="utf-8")
        command = [sys.executable, str(folder / "adapters/example/edge/helper_readonly.py"), "--config", str(file)]
        environment = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, [str(EDGE), os.environ.get("PYTHONPATH")])), "OUSIF_API_KEY": "lab-key", "PYTHONIOENCODING": "utf-8"}

        once = subprocess.run([*command, "--once"], capture_output=True, encoding="utf-8", env=environment, timeout=60)
        self.assertEqual(once.returncode, 0, once.stderr)
        self.assertIn("状态字段与通用字段表和 Profile 一致", once.stderr, "the Profile of the example fits what a real robot publishes")
        self.assertNotIn("模拟", once.stderr)

        run = subprocess.run([*command, "--samples", "3"], capture_output=True, encoding="utf-8", env=environment, timeout=60)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertEqual(stub.paths(), ["devices", "telemetry", "telemetry", "telemetry"])
        self.assertEqual([(state["battery_voltage_v"], state["source"], state["warnings"]) for state in stub.states()], [(47.6, "ros2-standard-messages", ["DIAGNOSTICS_STALE"])] * 3)

        for sign in (signal.SIGINT, signal.SIGTERM):  # Ctrl+C, and what systemd sends to stop a service
            agent = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8", env=environment)
            time.sleep(4)
            agent.send_signal(sign)
            output, errors = agent.communicate(timeout=20)
            self.assertEqual((agent.returncode, "已停止" in output, "Traceback" in errors), (0, True, False), f"{sign.name}: {output}{errors}")


if __name__ == "__main__":
    unittest.main()
