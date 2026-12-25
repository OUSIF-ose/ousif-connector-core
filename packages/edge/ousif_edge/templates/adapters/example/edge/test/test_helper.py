"""python3 -m unittest discover -s adapters/example/edge/test"""
import copy
import sys
import time
import unittest
from pathlib import Path

ADAPTER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ADAPTER / "edge"))

from helper_readonly import HelperReader  # noqa: E402
from ousif_edge import DeviceLost  # noqa: E402
from ousif_edge.sim import ros2 as stand_in  # noqa: E402
from ousif_edge.testing import ReaderTest  # noqa: E402


class HelperTest(ReaderTest):
    """The reader against the stand-in for rclpy and a robot that ousif-edge brings: "simulate" is true in the configuration."""

    adapter = ADAPTER

    def setUp(self):
        super().setUp()
        self.addCleanup(stand_in.ROBOT.update, copy.deepcopy(stand_in.ROBOT))
        self.reader = HelperReader(self.config("helper"))

    def test_the_state_is_reported_in_the_common_units(self):
        self.assertTrue(self.agent(self.reader, "helper").step())
        state = self.stub.states()[0]
        self.assertEqual((state["battery_percent"], state["battery_voltage_v"], state["emergency_stop"]), (71.0, 47.6, False))
        self.assertEqual(len(state["joint_positions_rad"]), 6)
        self.assertIn("SIMULATED_SOURCE", state["warnings"])
        self.assert_fits(self.reader, "helper")

    def test_a_silent_robot_is_not_reported_and_comes_back(self):
        agent = self.agent(self.reader, "helper")
        self.assertTrue(agent.step())
        self.reader.max_age_s = 0.5
        stand_in.ROBOT["silent"] = tuple(stand_in.TOPICS)
        time.sleep(0.7)
        with self.assertRaisesRegex(DeviceLost, "没有收到"):
            self.reader.read()
        self.assertFalse(agent.step())
        stand_in.ROBOT["silent"] = ()
        time.sleep(1.1)
        self.assertTrue(agent.step())

    def test_the_node_can_only_subscribe(self):
        self.reader.connect()
        self.addCleanup(self.reader.close)
        with self.assertRaises(AssertionError):
            self.reader.node.create_publisher


if __name__ == "__main__":
    unittest.main()
