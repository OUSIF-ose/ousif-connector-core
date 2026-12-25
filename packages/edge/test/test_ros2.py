"""python3 -m unittest discover -s packages/edge/test"""
import copy
import math
import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace as Message

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

import ousif_edge as edge  # noqa: E402
from ousif_edge import ConfigError, DeviceLost  # noqa: E402
from ousif_edge.protocols.ros2 import Ros2Reader, level, roll_pitch_yaw  # noqa: E402
from ousif_edge.sim import ros2 as stand_in  # noqa: E402

TOPICS = {"battery": "/battery_state", "odometry": "/odom", "fix": "/fix", "joints": "/joint_states", "diagnostics": "/diagnostics", "emergency_stop": "/emergency_stop"}


class Robot(Ros2Reader):
    profile_id = "acme-m1"
    settings_key = "m1"


def quaternion(roll: float, pitch: float, yaw: float) -> Message:
    cr, sr, cp, sp, cy, sy = math.cos(roll / 2), math.sin(roll / 2), math.cos(pitch / 2), math.sin(pitch / 2), math.cos(yaw / 2), math.sin(yaw / 2)
    return Message(x=sr * cp * cy - cr * sp * sy, y=cr * sp * cy + sr * cp * sy, z=cr * cp * sy - sr * sp * cy, w=cr * cp * cy + sr * sp * sy)


class ConversionTest(unittest.TestCase):
    def test_a_quaternion_becomes_roll_pitch_and_yaw(self):
        for angles in ((0.0, 0.0, 0.0), (0.3, 0.0, 0.0), (0.0, -0.4, 0.0), (0.0, 0.0, 2.5), (0.2, -0.5, -2.9), (1.2, 1.1, 0.7)):
            self.assertEqual(roll_pitch_yaw(quaternion(*angles)), [round(angle, 4) for angle in angles])
        doubled = quaternion(0.2, -0.5, 1.0)
        for name in "xyzw":
            setattr(doubled, name, getattr(doubled, name) * 2)
        self.assertEqual(roll_pitch_yaw(doubled), [0.2, -0.5, 1.0], "a quaternion that is not of length one")
        self.assertIsNone(roll_pitch_yaw(Message(x=0.0, y=0.0, z=0.0, w=0.0)), "all zeros means that the publisher did not set it")
        self.assertIsNone(roll_pitch_yaw(Message(x=math.nan, y=0.0, z=0.0, w=1.0)))

    def test_the_level_of_a_diagnostic_is_read_as_rclpy_hands_it_over(self):
        self.assertEqual([level(Message(level=value)) for value in (b"\x00", b"\x02", bytearray(b"\x03"), 1)], [0, 2, 3, 1])


class ReaderTest(unittest.TestCase):
    """The reader against the stand-in for rclpy and a robot. test_ros2_real.py runs it in a real ROS 2 environment."""

    def setUp(self):
        self.addCleanup(stand_in.ROBOT.update, copy.deepcopy(stand_in.ROBOT))

    def reader(self, kind=Robot, **settings) -> Ros2Reader:
        reader = kind({"m1": {"simulate": True, "topics": dict(TOPICS), **settings}})
        self.addCleanup(reader.close)
        reader.connect()
        return reader

    def test_the_state_has_the_common_names_and_units(self):
        reader = self.reader()
        state = edge.current(reader)
        self.assertEqual((state["battery_percent"], state["battery_voltage_v"], state["battery_current_a"], state["battery_temperature_c"]), (71.0, 47.6, -3.2, 29.5))
        self.assertIs(state["charging"], False)
        self.assertEqual((state["speed_m_s"], state["body_velocity_m_s"]), (0.5, [0.5, 0.0, 0.0]))
        self.assertAlmostEqual(math.hypot(*state["position_m"][:2]), 3.0, delta=0.01)
        self.assertEqual(state["rpy_rad"][:2], [0.0, 0.0])
        self.assertEqual((len(state["joint_positions_rad"]), state["alert_codes"], state["emergency_stop"]), (6, [], False))
        self.assertAlmostEqual(state["position"]["latitude"], 22.5431, delta=0.001)
        self.assertNotIn("altitude_m", state["position"], "the fix gives the height above the ellipsoid, not above sea level")
        self.assertEqual((state["acme_ellipsoid_altitude_m"], state["warnings"]), (41.7, ["SIMULATED_SOURCE"]))
        self.assertNotIn("unread_fields", state)

    def test_what_the_robot_does_not_measure_is_left_out_and_named(self):
        stand_in.ROBOT.update(percentage=math.nan, temperature=math.nan, current=math.nan, power_supply_status=0, fix_status=-1)
        reader = self.reader()
        state = edge.current(reader)
        self.assertFalse({"battery_percent", "battery_temperature_c", "battery_current_a", "charging", "position"} & set(state))
        self.assertEqual(sorted(state["unread_fields"]), ["battery_current_a", "battery_percent", "battery_temperature_c"])
        self.assertEqual((state["battery_voltage_v"], state["warnings"]), (47.6, ["NO_POSITION_FIX", "SIMULATED_SOURCE"]))
        stand_in.ROBOT.update(percentage=71.0, power_supply_status=1)  # a driver that sends 0 to 100 where the message says 0 to 1
        time.sleep(1.1)
        state = edge.current(reader)
        self.assertEqual(("battery_percent" in state, state["charging"]), (False, True))
        self.assertIn("percentage", state["unread_fields"])

    def test_faults_and_the_emergency_stop_are_reported(self):
        stand_in.ROBOT["diagnostics"].update({"base/motor_right": (2, "overcurrent"), "arm/controller": (3, "no data"), "base/lidar": (1, "dirty"), "arm/gripper": (2, "jam")})
        stand_in.ROBOT["emergency_stop"] = True
        state = self.reader().read()
        self.assertEqual((state["alert_codes"], state["warnings"], state["emergency_stop"]), (["arm/gripper", "base/motor_right"], ["DIAGNOSTICS_STALE"], True))

    def test_the_joints_are_reported_in_the_order_of_the_configuration(self):
        order = ["arm_joint_6", "arm_joint_1", "arm_joint_3"]
        reader = self.reader(joints=order)
        every = dict(zip(stand_in.JOINTS, stand_in.sample("/joint_states").position))
        for got, name in zip(reader.read()["joint_positions_rad"], order):
            self.assertAlmostEqual(got, every[name], delta=0.05)
        reader.joint_order = ["arm_joint_1", "wrist"]
        state = reader.read()
        self.assertEqual(("joint_positions_rad" in state, state["unread_fields"]), (False, ["joint_positions_rad"]))

    def test_a_topic_that_falls_silent_is_named_and_a_silent_robot_is_lost(self):
        reader = self.reader(max_age_s=0.5)
        reader.read()
        stand_in.ROBOT["silent"] = ("/joint_states", "/fix")
        time.sleep(0.7)
        state = reader.read()
        self.assertEqual((sorted(state["unread_fields"]), "joint_positions_rad" in state, "position" in state), (["/fix", "/joint_states"], False, False))
        stand_in.ROBOT["silent"] = tuple(topic for topic in stand_in.TOPICS if topic != "/emergency_stop")
        time.sleep(0.7)
        with self.assertRaisesRegex(DeviceLost, "0.5 秒没有收到 /battery_state、/odom、/fix、/joint_states、/diagnostics$"):
            reader.read()  # the kept value of the emergency stop is still listed, as after a power cut; it does not count as a sign of life
        stand_in.ROBOT["silent"] = ()
        time.sleep(1.1)
        self.assertNotIn("unread_fields", reader.read())

    def test_a_value_that_is_published_once_and_kept_stays_current_while_its_publisher_is_there(self):
        reader = self.reader(max_age_s=0.5)
        self.assertEqual(reader.kept, {"emergency_stop"})
        self.assertIs(reader.read()["emergency_stop"], False, "the kept value arrives although it was published before the reader came")
        time.sleep(0.8)
        state = reader.read()
        self.assertEqual((state["emergency_stop"], "unread_fields" in state), (False, False), "older than max_age_s and still the current value")
        stand_in.ROBOT["emergency_stop"] = True
        self.assertIs(reader.read()["emergency_stop"], True)
        stand_in.ROBOT["silent"] = ("/emergency_stop",)  # its publisher has gone; from then on the value ages like any other
        time.sleep(0.6)
        state = reader.read()
        self.assertEqual(("emergency_stop" in state, "/emergency_stop" in state["unread_fields"]), (False, True))

    def test_the_first_state_waits_for_the_slow_topics(self):
        started = time.monotonic()
        reader = self.reader()
        self.assertGreater(time.monotonic() - started, 0.4, "the stand-in sends battery, fix and diagnostics once per second, like a robot")
        self.assertNotIn("unread_fields", reader.read())

    def test_a_robot_with_fewer_topics_and_with_messages_of_its_own(self):
        class Own(Robot):
            more_topics = {"stop_button": "std_msgs/msg/Bool"}

            def vendor_state(self, fresh):
                return {} if fresh("stop_button") is None else {self.prefix + "stop_button": fresh("stop_button").data}

        reader = self.reader(Own, topics={"battery": "battery_state", "odometry": None, "stop_button": "/emergency_stop"})
        self.assertEqual(sorted(reader.read()), ["acme_stop_button", "battery_current_a", "battery_percent", "battery_temperature_c", "battery_voltage_v", "charging", "warnings"])
        self.assertEqual(reader.kept, {"stop_button"})

    def test_settings_that_cannot_work_are_named(self):
        for topics, message in ((None, "缺少 topics"), (["/odom"], "topics 写成"), ({"battery": "/battery_state", "lidar": "/scan"}, "不认识 lidar"),
                                ({"battery": None}, "至少要有一个话题")):
            with self.assertRaisesRegex(ConfigError, message):
                Robot({"m1": {"simulate": True, **({} if topics is None else {"topics": topics})}})
        for topics, error, message in (({"battery": "/battery", "odometry": "/odom"}, DeviceLost, "0.3 秒内没有发现话题 /battery。"),
                                       ({"battery": "/odom"}, ConfigError, "话题 /odom 的类型是 nav_msgs/msg/Odometry，battery 需要 sensor_msgs/msg/BatteryState")):
            reader = Robot({"m1": {"simulate": True, "topics": topics, "connect_timeout_s": 0.3}})
            self.addCleanup(reader.close)
            with self.assertRaisesRegex(error, message):
                reader.connect()
        with self.assertRaisesRegex(ConfigError, "没有加载 ROS 2 环境"):
            Robot({"m1": {"topics": dict(TOPICS)}}).connect()  # this computer has no ROS 2

    def test_the_node_only_subscribes(self):
        reader = self.reader()
        reader.read()
        for name in ("create_publisher", "create_client", "create_service", "create_timer"):
            with self.assertRaises(AssertionError, msg=name):
                getattr(reader.node, name)
        source = (EDGE / "ousif_edge/protocols/ros2.py").read_text(encoding="utf-8")
        self.assertEqual([word for word in ("create_publisher", "create_client", "ActionClient", ".publish(", "call_async") if word in source], [])


if __name__ == "__main__":
    unittest.main()
