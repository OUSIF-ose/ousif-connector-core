"""python3 -m unittest discover -s packages/edge/test"""
import os
import sys
import time
import unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import ConfigError, DeviceLost  # noqa: E402
from ousif_edge.protocols.vda5050 import Subscriber, Vda5050Reader, measure, packet  # noqa: E402
from ousif_edge.sim.vda5050 import Broker, Vehicle  # noqa: E402


class Agv(Vda5050Reader):
    profile_id = "acme-agv"
    settings_key = "agv"


class PacketTest(unittest.TestCase):
    def test_the_length_of_a_packet_takes_one_to_four_bytes(self):
        for size, head in ((0, 2), (127, 2), (128, 3), (16_383, 3), (16_384, 4), (2_097_152, 5)):
            data = packet(0x30, bytes(size))
            self.assertEqual((len(data), measure(bytearray(data))), (head + size, (head, size)))
            self.assertIsNone(measure(bytearray(data[:head - 1])), "the length itself is incomplete")
        with self.assertRaises(ConnectionError):
            measure(bytearray(b"\x30\xff\xff\xff\xff\x01"))

    def test_the_address_of_the_broker_carries_no_password(self):
        for wrong in ("192.168.1.5", "http://broker", "mqtt://user:secret@broker:1883", "mqtt://broker:1883/topic", "mqtt://:1883", "mqtt://broker:port"):
            with self.assertRaisesRegex(ConfigError, "broker 写成", msg=wrong):
                Subscriber(wrong, [], print)
        self.assertEqual((Subscriber("mqtt://broker", [], print).port, Subscriber("mqtts://broker", [], print).port), (1883, 8883))


class ReaderTest(unittest.TestCase):
    """The reader against the stand-in for a broker and a vehicle, with the field names of version 2 and of version 3."""

    def setUp(self):
        self.addCleanup(setattr, Vehicle, "state_s", Vehicle.state_s)
        self.addCleanup(setattr, Vehicle, "motion_s", Vehicle.motion_s)
        Vehicle.state_s, Vehicle.motion_s = 0.2, 0.1

    def reader(self, version: str = "2.1.0", **settings) -> Agv:
        reader = Agv({"agv": {"simulate": True, "simulate_version": version, **settings}})
        self.addCleanup(reader.close)
        reader.connect()
        return reader

    def change(self, reader: Agv, **values) -> dict:
        reader.broker.vehicle.values.update(values)
        time.sleep(0.5)
        return reader.read()

    def test_the_state_has_the_common_names_whatever_the_version(self):
        for version, topic in (("2.1.0", "uagv/v2/EXAMPLE/agv-01"), ("3.0.1", "vda5050/v3/EXAMPLE/agv-01")):
            with self.subTest(version=version):
                reader = self.reader(version)
                self.assertTrue(reader.simulated)
                self.assertEqual(reader.broker.vehicle.topic, topic)
                state = reader.read()
                self.assertEqual((state["battery_percent"], state["battery_voltage_v"], state["charging"]), (64.0, 25.1, False))
                self.assertEqual((state["control_mode"], state["emergency_stop"], state["alert_codes"], state["warnings"]), ("AUTOMATIC", False, [], []))
                self.assertEqual((state["speed_m_s"], state["body_velocity_m_s"]), (0.8, [0.8, 0.0, 0.0]))
                self.assertEqual((len(state["position_m"]), state["position_m"][2], state["acme_map_id"]), (3, 0.0, "hall-1"))
                self.assertEqual((state["acme_driving"], state["acme_paused"], state["acme_order_id"], state["acme_last_node_id"]), (True, False, "order-0007", "n3"))
                self.assertNotIn("unread_fields", state)

    def test_the_position_follows_the_faster_topic(self):
        reader = self.reader()
        far = {"x": 500.0, "y": 500.0, "theta": 1.0, "mapId": "elsewhere", "positionInitialized": True}
        self.assertLess(self.change(reader, agvPosition=far)["position_m"][0], 50, "visualization is newer than state")
        reader.broker.vehicle.motion = lambda: {}  # a vehicle that does not publish its position on visualization
        reader.motion_age_s = 0.1
        self.assertEqual(self.change(reader)["position_m"], [500.0, 500.0, 0.0])

    def test_faults_and_stops_are_reported(self):
        for version, stop, level in (("2.1.0", "eStop", "FATAL"), ("3.0.1", "activeEmergencyStop", "CRITICAL")):
            with self.subTest(version=version):
                reader = self.reader(version)
                errors = [{"errorType": "E-104", "errorLevel": "WARNING"}, {"errorType": "E-220", "errorLevel": level}, {"errorType": "E-104", "errorLevel": "WARNING"}]
                state = self.change(reader, errors=errors, safetyState={stop: "MANUAL", "fieldViolation": True}, operatingMode="MANUAL", driving=False)
                self.assertEqual((state["alert_codes"], state["emergency_stop"], state["control_mode"]), (["E-104", "E-220"], True, "MANUAL"))
                self.assertEqual(state["warnings"], ["FIELD_VIOLATION", f"ERROR_{level}"])
                self.assertIs(state["acme_driving"], False)

    def test_a_position_that_the_vehicle_does_not_trust_is_not_reported(self):
        for version, name, trusted in (("2.1.0", "agvPosition", "positionInitialized"), ("3.0.1", "mobileRobotPosition", "localized")):
            with self.subTest(version=version):
                reader = self.reader(version)
                reader.broker.vehicle.motion = lambda: {}
                reader.motion_age_s = 0.1
                state = self.change(reader, **{name: {"x": 1.0, "y": 2.0, "theta": 0.0, "mapId": "hall-1", trusted: False}})
                self.assertEqual((state["warnings"], "position_m" in state, "acme_theta_rad" in state), (["NOT_LOCALIZED"], False, False))

    def test_a_value_of_the_wrong_kind_is_named_and_not_guessed(self):
        reader = self.reader()
        reader.broker.vehicle.motion = lambda: {}
        reader.motion_age_s = 0.1
        state = self.change(reader, batteryState={"batteryCharge": 140, "batteryVoltage": "25.1", "charging": "no"}, operatingMode=3, driving="yes",
                            agvPosition={"x": "1", "y": 2.0, "theta": 0.0, "mapId": "hall-1", "positionInitialized": True}, errors="none", safetyState=None)
        self.assertEqual(state["unread_fields"], ["batteryCharge", "batteryVoltage", "charging", "x, y, theta", "operatingMode", "driving"])
        self.assertFalse({"battery_percent", "battery_voltage_v", "charging", "position_m", "control_mode", "alert_codes", "emergency_stop", "acme_driving"} & set(state))

    def test_the_vehicle_s_own_report_of_its_connection_ends_the_reports(self):
        for version, reports in (("2.1.0", ("OFFLINE", "CONNECTIONBROKEN")), ("3.0.1", ("CONNECTION_BROKEN", "HIBERNATING"))):
            reader = self.reader(version)
            for report in reports:
                with self.subTest(version=version, report=report):
                    reader.broker.vehicle.connection(report)
                    time.sleep(0.2)
                    with self.assertRaisesRegex(DeviceLost, f"连接状态是 {report}"):
                        reader.read()
            reader.broker.vehicle.connection("ONLINE")
            time.sleep(0.4)
            self.assertIn("battery_percent", reader.read())

    def test_a_vehicle_that_is_offline_is_reported_at_once_and_a_silent_one_after_the_wait(self):
        broker = Broker()
        self.addCleanup(broker.close)
        broker.vehicle.silent = True
        settings = {"broker": broker.url, "topic": broker.vehicle.topic + "/", "connect_timeout_s": 0.6}
        reader = Agv({"agv": settings})
        self.addCleanup(reader.close)
        with self.assertRaisesRegex(DeviceLost, "0.6 秒内没有收到 uagv/v2/EXAMPLE/agv-01/state"):
            reader.connect()
        reader.close()
        broker.vehicle.connection("OFFLINE")
        started = time.monotonic()
        with self.assertRaisesRegex(DeviceLost, "OFFLINE"):
            Agv({"agv": {**settings, "connect_timeout_s": 30}}).connect()
        self.assertLess(time.monotonic() - started, 3)

    def test_old_states_are_not_repeated(self):
        reader = self.reader(state_timeout_s=0.6)
        reader.read()
        reader.broker.vehicle.silent = True
        time.sleep(0.8)
        with self.assertRaisesRegex(DeviceLost, "0.6 秒没有收到 state"):
            reader.read()
        reader.broker.vehicle.silent = False
        time.sleep(0.5)
        reader.read()

    def test_a_broker_that_restarts_is_found_again_and_what_was_heard_before_does_not_count(self):
        reader = self.reader(state_timeout_s=60)
        reader.read()
        reader.broker.vehicle.silent = True
        reader.broker.drop()
        time.sleep(0.3)
        with self.assertRaisesRegex(DeviceLost, "连接断开"):
            reader.read()
        deadline = time.monotonic() + 6
        while not reader.client.subscribed.is_set() and time.monotonic() < deadline:
            time.sleep(0.1)
        self.assertTrue(reader.client.subscribed.is_set(), "the reader did not come back")
        with self.assertRaisesRegex(DeviceLost, "没有收到 state"):
            reader.read()  # the last state is a few seconds old, but it is from before the gap
        reader.broker.vehicle.silent = False
        time.sleep(0.5)
        self.assertEqual(reader.read()["battery_percent"], 64.0)

    def test_a_broker_that_says_no_names_the_setting(self):
        broker = Broker()
        self.addCleanup(broker.close)
        settings = {"agv": {"broker": broker.url, "topic": broker.vehicle.topic, "connect_timeout_s": 3}}
        for change, message in ((dict(refuse=5), "没有连接的权限"), (dict(refuse=3), "暂时不可用"), (dict(refuse=0, deny=True), "不允许订阅 uagv/v2/EXAMPLE/agv-01/state"),
                                (dict(deny=False, accounts={"lab": "secret"}), "用户名或密码不对")):
            vars(broker).update(change)
            reader = Agv(settings)
            self.addCleanup(reader.close)
            with self.assertRaisesRegex(ConfigError, message):
                reader.connect()
        os.environ.update(OUSIF_MQTT_USERNAME="lab", OUSIF_MQTT_PASSWORD="secret")
        self.addCleanup(os.environ.pop, "OUSIF_MQTT_USERNAME")
        self.addCleanup(os.environ.pop, "OUSIF_MQTT_PASSWORD")
        reader = Agv(settings)
        self.addCleanup(reader.close)
        reader.connect()
        self.assertFalse(reader.simulated)
        self.assertEqual(reader.read()["battery_percent"], 64.0)

    def test_settings_that_cannot_work_are_named(self):
        for settings, message in (({}, "缺少 broker"), ({"broker": "mqtt://127.0.0.1:1"}, "缺少 topic"), ({"broker": "mqtt://127.0.0.1:1", "topic": "uagv/v2/+/+"}, "不带通配符"),
                                  ({"broker": "mqtt://127.0.0.1:1", "topic": "uagv/v2/ACME/agv-01/state"}, "不带最后的 state"), ({"broker": "127.0.0.1", "topic": "a/b"}, "broker 写成")):
            with self.assertRaisesRegex(ConfigError, message, msg=settings):
                Agv({"agv": settings}).connect()
        nobody = Agv({"agv": {"broker": "mqtt://127.0.0.1:1", "topic": "uagv/v2/ACME/agv-01", "connect_timeout_s": 0.5}})
        self.addCleanup(nobody.close)
        with self.assertRaisesRegex(DeviceLost, "连接断开"):
            nobody.connect()

    def test_the_reader_never_publishes(self):
        reader = self.reader()
        reader.read()
        time.sleep(0.3)
        self.assertEqual(reader.broker.from_clients, [])
        source = (EDGE / "ousif_edge/protocols/vda5050.py").read_text(encoding="utf-8")
        self.assertEqual([line for line in source.split("\n") if "packet(0x3" in line], [], "no line builds a PUBLISH packet")


if __name__ == "__main__":
    unittest.main()
