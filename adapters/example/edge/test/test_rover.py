"""python3 -m unittest discover -s adapters/example/edge/test"""
import sys
import unittest
from pathlib import Path

ADAPTER = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ADAPTER / "edge"), str(ADAPTER / "edge/fake_sdk"), str(ADAPTER.parents[1] / "packages/edge")]

import example_sdk as sdk  # noqa: E402
from ousif_edge import ConfigError, DeviceLost  # noqa: E402
from rover_readonly import RoverReader  # noqa: E402
from testing import ReaderTest  # noqa: E402


class RoverTest(ReaderTest):
    adapter = ADAPTER

    def setUp(self):
        super().setUp()
        self.addCleanup(sdk.STATE.update, dict(sdk.STATE))
        self.reader = RoverReader(self.config("rover"))

    def test_the_state_is_reported_in_the_common_units(self):
        self.assertTrue(self.agent(self.reader, "rover").step())
        state = self.stub.states()[0]
        self.assertEqual((state["battery_percent"], state["speed_m_s"], state["system_mode"]), (82.0, 0.5, "PATROL"))
        self.assertAlmostEqual(state["rpy_rad"][2], 1.57, delta=0.05)
        self.assert_fits(self.reader, "rover")

    def test_a_lost_device_is_not_reported_and_comes_back(self):
        agent = self.agent(self.reader, "rover")
        self.assertTrue(agent.step())
        sdk.STATE.update(connected=False, reachable=False)
        self.assertEqual(agent.run(samples=3), 0)
        self.assertEqual(len(self.stub.states()), 1)
        sdk.STATE.update(connected=True, reachable=True)
        self.assertTrue(agent.step())

    def test_a_device_that_does_not_answer_is_named(self):
        sdk.STATE["reachable"] = False
        with self.assertRaisesRegex(DeviceLost, self.reader.config["rover"]["robot_ip"]):
            self.reader.connect()

    def test_a_missing_sdk_names_the_setting(self):
        loaded = sys.modules.pop("example_sdk")
        self.addCleanup(sys.modules.__setitem__, "example_sdk", loaded)
        found = sys.path[:]
        self.addCleanup(sys.path.__setitem__, slice(None), found)
        sys.path[:] = [folder for folder in sys.path if not folder.endswith("fake_sdk")]
        self.reader.config["rover"]["sdk_path"] = "/nonexistent"
        with self.assertRaisesRegex(ConfigError, "sdk_path"):
            self.reader.connect()

    def test_motion_functions_cannot_be_reached(self):
        self.reader.connect()
        for name in ("drive", "stop"):
            with self.assertRaises(AttributeError, msg=name):
                getattr(self.reader.robot, name)


if __name__ == "__main__":
    unittest.main()
