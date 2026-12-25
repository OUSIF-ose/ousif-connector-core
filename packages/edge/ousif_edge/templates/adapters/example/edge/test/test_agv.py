"""python3 -m unittest discover -s adapters/example/edge/test"""
import sys
import time
import unittest
from pathlib import Path

ADAPTER = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ADAPTER / "edge"))

from agv_readonly import AgvReader  # noqa: E402
from ousif_edge import DeviceLost  # noqa: E402
from ousif_edge.testing import ReaderTest  # noqa: E402


class AgvTest(ReaderTest):
    """The reader against the stand-in for a broker and a vehicle that ousif-edge brings: "simulate" is true in the configuration."""

    adapter = ADAPTER

    def setUp(self):
        super().setUp()
        self.reader = AgvReader(self.config("agv"))

    def test_the_state_is_reported_in_the_common_units(self):
        self.assertTrue(self.agent(self.reader, "agv").step())
        state = self.stub.states()[0]
        self.assertEqual((state["battery_percent"], state["control_mode"], state["emergency_stop"]), (64.0, "AUTOMATIC", False))
        self.assertEqual(state["speed_m_s"], 0.8)
        self.assertIn("SIMULATED_SOURCE", state["warnings"])
        self.assert_fits(self.reader, "agv")

    def test_a_vehicle_that_goes_offline_is_not_reported_and_comes_back(self):
        agent = self.agent(self.reader, "agv")
        self.assertTrue(agent.step())
        vehicle = self.reader.broker.vehicle
        vehicle.connection("OFFLINE")
        time.sleep(0.3)
        with self.assertRaisesRegex(DeviceLost, "OFFLINE"):
            self.reader.read()
        self.assertFalse(agent.step())
        vehicle.connection("ONLINE")
        time.sleep(0.3)
        self.assertTrue(agent.step())

    def test_the_reader_publishes_nothing(self):
        self.assertTrue(self.agent(self.reader, "agv").step())
        self.assertEqual(self.reader.broker.from_clients, [])


if __name__ == "__main__":
    unittest.main()
