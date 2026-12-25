"""python3 -m unittest discover -s adapters/agibot/edge/test"""
import sys
import unittest
from pathlib import Path

ADAPTER = Path(__file__).resolve().parents[2]
FAKES = ADAPTER / "edge/test/fakes"
sys.path[:0] = [str(ADAPTER / "edge"), str(FAKES), str(FAKES / "ros"), str(ADAPTER.parents[1] / "packages/edge")]

import mc_sdk_zsl_1_py as fake_sdk  # noqa: E402
import rclpy as fake_ros  # noqa: E402
import x2_readonly  # noqa: E402
from d1_readonly import D1Reader  # noqa: E402
from ousif_edge import DeviceLost  # noqa: E402
from ousif_edge.testing import ReaderTest  # noqa: E402
from x2_readonly import X2Reader  # noqa: E402


class D1Test(ReaderTest):
    adapter = ADAPTER

    def setUp(self):
        super().setUp()
        fake_sdk.STATE.update(connected=True, battery=76, mode=51)
        config = self.config("d1-ultra")
        config["d1"].update(sdk_lib="/nonexistent", connect_timeout_s=0.3)
        self.reader = D1Reader(config)

    def test_the_state_is_reported_in_the_common_units(self):
        self.assertTrue(self.agent(self.reader, "d1-ultra").step())
        state = self.stub.states()[0]
        self.assertEqual((state["battery_percent"], state["control_mode"], state["control_mode_text"]), (76, 51, "趴下"))
        self.assertEqual(state["warnings"], [])
        self.assert_fits(self.reader, "d1-ultra")

    def test_motion_functions_cannot_be_reached(self):
        self.reader.connect()
        for name in ("standUp", "lieDown", "passive", "move", "jump", "frontJump", "backflip", "shakeHand", "twoLegStand", "attitudeControl"):
            with self.assertRaises(AttributeError, msg=name):
                getattr(self.reader.robot, name)

    def test_a_low_battery_and_a_robot_that_does_not_lie_down_give_warnings(self):
        self.reader.connect()
        fake_sdk.STATE.update(battery=20, mode=1)
        self.assertEqual(self.reader.read()["warnings"], ["LOW_BATTERY", "NOT_LYING_DOWN"])

    def test_a_lost_robot_is_not_reported_and_never_reconnected(self):
        agent = self.agent(self.reader, "d1-ultra")
        agent.run(samples=1)
        self.reader.connect = lambda: self.fail("connecting takes control away from the remote controller")
        fake_sdk.STATE["connected"] = False
        self.assertEqual(agent.run(samples=3), 0)
        self.assertEqual(len(self.stub.states()), 1)
        fake_sdk.STATE["connected"] = True
        self.assertTrue(agent.step())

    def test_without_a_connection_the_setting_to_check_is_named(self):
        fake_sdk.STATE["connected"] = False
        with self.assertRaisesRegex(DeviceLost, "target_ip"):
            self.reader.connect()


class X2Test(ReaderTest):
    adapter = ADAPTER

    def setUp(self):
        super().setUp()
        self.reader = X2Reader({"x2": {"max_age_s": 1, "connect_timeout_s": 0.3}})

    def test_nested_fields_status_names_and_alerts_are_read(self):
        self.assertTrue(self.agent(self.reader, "x2-ultra").step())
        state = self.stub.states()[0]
        self.assertEqual((state["battery_percent"], state["battery_temperature_c"]), (88, 31.25))
        self.assertEqual((state["system_mode"], state["system_status"]), ("Business", "IN_READY"))
        self.assertEqual(state["alert_codes"], ["A-052"])
        self.assertNotIn("unread_fields", state)
        # Not declared on purpose: the unit of the voltage has to be confirmed on the robot first.
        self.assert_fits(self.reader, "x2-ultra", ["battery_voltage_v：读到了，但 Profile 的 capabilities.properties 没有写"])

    def test_a_message_that_differs_from_the_manual_is_reported_instead_of_guessed(self):
        self.reader.connect()
        self.addCleanup(self.reader.close)
        original = fake_ros.SAMPLES[x2_readonly.BATTERY]
        self.addCleanup(fake_ros.SAMPLES.__setitem__, x2_readonly.BATTERY, original)
        fake_ros.SAMPLES[x2_readonly.BATTERY] = fake_ros.Message(soc=88)
        state = self.reader.read()
        self.assertNotIn("battery_percent", state)
        self.assertIn("battery_remaining_capacity_percentage", state["unread_fields"])

    def test_missing_topics_are_named(self):
        original = fake_ros.TYPES.pop(x2_readonly.SYSTEM)
        self.addCleanup(fake_ros.TYPES.__setitem__, x2_readonly.SYSTEM, original)
        with self.assertRaisesRegex(DeviceLost, "/aima/sm/system_state"):
            self.reader.connect()


if __name__ == "__main__":
    unittest.main()
