"""python3 -m unittest discover -s adapters/example/edge/test"""
import sys
import time
import unittest
from pathlib import Path

ADAPTER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ADAPTER / "edge"))

from drone_readonly import DroneReader  # noqa: E402
from ousif_edge import DeviceLost  # noqa: E402
from ousif_edge.testing import ReaderTest  # noqa: E402


class DroneTest(ReaderTest):
    """The reader against the stand-in for a flight controller that ousif-edge brings: "simulate" is true in the configuration."""

    adapter = ADAPTER

    def setUp(self):
        super().setUp()
        self.reader = DroneReader(self.config("drone"))

    def test_the_state_is_reported_in_the_common_units(self):
        self.assertTrue(self.agent(self.reader, "drone").step())
        state = self.stub.states()[0]
        self.assertEqual((state["battery_percent"], state["battery_voltage_v"], state["system_mode"]), (76.0, 15.92, "ARMED"))
        self.assertEqual(state["control_mode"], 4)
        self.assertAlmostEqual(state["relative_altitude_m"], 30.0, delta=0.5)
        self.assertIn("SIMULATED_SOURCE", state["warnings"])
        self.assert_fits(self.reader, "drone")

    def test_a_silent_link_is_not_reported_and_comes_back(self):
        agent = self.agent(self.reader, "drone")
        self.assertTrue(agent.step())
        self.reader.max_age_s = 0.6
        self.reader.vehicle.silent = True
        time.sleep(0.8)
        with self.assertRaisesRegex(DeviceLost, "心跳"):
            self.reader.read()
        self.assertFalse(agent.step())
        self.reader.vehicle.silent = False
        time.sleep(1.3)
        self.assertTrue(agent.step())

    def test_a_value_that_the_vehicle_does_not_measure_is_left_out(self):
        self.reader.connect()
        self.addCleanup(self.reader.close)
        self.reader.vehicle.values["SYS_STATUS"].update(battery_remaining=-1, voltage_battery=0xFFFF, current_battery=-1)
        self.reader.vehicle.values["BATTERY_STATUS"] = None
        self.reader.latest.clear()
        time.sleep(1.3)
        state = self.reader.read()
        self.assertFalse({"battery_percent", "battery_voltage_v", "battery_current_a", "battery_temperature_c", "charging"} & set(state))


if __name__ == "__main__":
    unittest.main()
