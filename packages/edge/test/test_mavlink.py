"""python3 -m unittest discover -s packages/edge/test"""
import importlib.util
import json
import math
import os
import select
import socket
import sys
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))

from ousif_edge import Agent, ConfigError, DeviceLost  # noqa: E402
from ousif_edge.protocols.mavlink import MESSAGES, MavlinkReader, Parser, SerialPort, body_velocity, checksum, endpoint  # noqa: E402
from ousif_edge.sim.mavlink import Vehicle  # noqa: E402

REFERENCE = json.loads((EDGE / "test/fixtures/mavlink-frames.json").read_text(encoding="utf-8"))["frames"]
KNOWN = {name for name, _extra, _layout, _names in MESSAGES.values()}


class Drone(MavlinkReader):
    profile_id = "acme-x1"
    settings_key = "x1"


class DecoderTest(unittest.TestCase):
    """The decoder against frames that pymavlink, the reference implementation, encoded. See fixtures/make_mavlink_frames.py."""

    def test_the_checksum_is_crc_16_mcrf4xx(self):
        self.assertEqual(checksum(b"123456789"), 0x6F91)

    def test_frames_of_the_reference_implementation_carry_the_same_values(self):
        read = 0
        for item in REFERENCE:
            with self.subTest(name=item["name"], version=item["version"], signed=item["signed"]):
                found = list(Parser().feed(bytes.fromhex(item["hex"]), final=True))
                if item["name"] not in KNOWN:
                    self.assertEqual(found, [], "a message that the reader does not know is skipped")
                    continue
                (system, component, name, fields), = found
                self.assertEqual((system, component, name), (item["system"], item["component"], item["name"]))
                for field, value in item["fields"].items():
                    for got, expected in zip(*(side if isinstance(side, list) else [side] for side in (fields[field], value))):
                        self.assertTrue(math.isclose(got, expected, rel_tol=1e-6, abs_tol=1e-6), f"{field}: {got} is not {expected}")
                read += 1
        self.assertGreaterEqual(read, 36, "MAVLink 1, MAVLink 2 and signed MAVLink 2 frames of every known message")

    def test_a_stream_is_read_whatever_its_pieces_and_the_bytes_between_frames(self):
        wanted = [item["name"] for item in REFERENCE if item["name"] in KNOWN]
        for before, between in ((b"", b""), (b"\x00\xfe\x01garbage\xfd", b"\x13\x37"), (b"\xfd\xfd\xfe\xfe\x00\xfd\x05", b"\xfe")):
            stream = before + b"".join(bytes.fromhex(item["hex"]) + between for item in REFERENCE)
            for size in (1, 7, 64, len(stream)):
                parser, names = Parser(), []
                for start in range(0, len(stream), size):
                    names += [name for _system, _component, name, _fields in parser.feed(stream[start:start + size])]
                names += [name for _system, _component, name, _fields in parser.feed(b"", final=True)]
                self.assertEqual(names, wanted, f"pieces of {size} bytes, {between!r} between frames")

    def test_a_frame_with_one_changed_byte_is_never_read(self):
        for item in REFERENCE:
            frame = bytes.fromhex(item["hex"])
            checked = len(frame) - (13 if item["signed"] else 0)  # the signature cannot be checked without the key
            for at in range(1, checked):
                damaged = frame[:at] + bytes([frame[at] ^ 0x40]) + frame[at + 1:]
                self.assertEqual(list(Parser().feed(damaged, final=True)), [], f"{item['name']} MAVLink {item['version']}, byte {at}")

    def test_a_velocity_is_turned_into_the_axes_of_the_vehicle(self):
        self.assertEqual(body_velocity(2, 0, 0, 0, 0, 0), [2, 0, 0], "flying north, nose north")
        self.assertEqual(body_velocity(0, 2, 0, 0, 0, math.pi / 2), [2, 0, 0], "flying east, nose east")
        self.assertEqual(body_velocity(0, 2, 0, 0, 0, 0), [0, -2, 0], "drifting east with the nose north is a drift to the right")
        self.assertEqual(body_velocity(0, 0, 1, 0, 0, 0.7), [0, 0, -1], "sinking")

    def test_the_place_to_listen_is_written_as_an_address(self):
        self.assertEqual(endpoint("udp://0.0.0.0:14550"), ("udp", "0.0.0.0", 14550))
        self.assertEqual(endpoint("tcp://192.168.1.10:5760"), ("tcp", "192.168.1.10", 5760))
        self.assertEqual(endpoint("serial:///dev/ttyUSB0?baud=57600"), ("serial", "/dev/ttyUSB0", 57600))
        for wrong in ("14550", "udp://0.0.0.0", "serial:///dev/ttyUSB0", "udpout://10.0.0.1:14550", "udp://0.0.0.0:14550/x", "udp://host:port"):
            with self.assertRaisesRegex(ConfigError, "listen", msg=wrong):
                endpoint(wrong)


class SerialTest(unittest.TestCase):
    def test_the_port_needs_a_local_path_and_one_positive_baud_rate(self):
        for wrong in ("serial://host/dev/ttyUSB0?baud=57600", "serial:///?baud=57600", "serial:///dev/ttyUSB0",
                      "serial:///dev/../tmp/radio?baud=57600", "serial:///dev/ttyUSB0?baud=57600#extra",
                      "serial:///dev/ttyUSB0?baud=0", "serial:///dev/ttyUSB0?baud=57k", "serial:///dev/ttyUSB0?baud=9600&baud=57600"):
            with self.assertRaisesRegex(ConfigError, "listen", msg=wrong):
                endpoint(wrong)

    def test_other_platforms_suggest_a_forwarder(self):
        with patch.object(sys, "platform", "win32"), self.assertRaisesRegex(ConfigError, "Linux.*转发"):
            Drone({"x1": {"listen": "serial:///dev/ttyUSB0?baud=57600"}}).connect()

    @unittest.skipUnless(sys.platform == "linux", "requires Linux pseudo-terminals")
    def test_unknown_baud_is_a_configuration_error_before_opening(self):
        with patch("os.open") as opening, self.assertRaisesRegex(ConfigError, "12345"):
            Drone({"x1": {"listen": "serial:///dev/ttyUSB0?baud=12345"}}).connect()
        opening.assert_not_called()

    @unittest.skipUnless(sys.platform == "linux", "requires Linux serial settings")
    def test_denied_access_is_a_configuration_error_but_a_missing_radio_can_return(self):
        path = "/dev/serial/by-id/test-radio"
        reader = Drone({"x1": {"listen": f"serial://{path}?baud=57600"}})
        with patch("os.open", side_effect=PermissionError()), self.assertRaisesRegex(ConfigError, f"{path}.*dialout"):
            reader.connect()
        with patch("os.open", side_effect=FileNotFoundError()), self.assertRaisesRegex(DeviceLost, path):
            reader.connect()

    @unittest.skipUnless(sys.platform == "linux", "requires Linux pseudo-terminals")
    def test_agent_reopens_the_same_path_without_reporting_the_previous_battery(self):
        path = "/dev/serial/by-id/test-radio"
        opened = []

        class Radio(SerialPort):
            # A stable device link can point at a different port after replugging.
            def __init__(self, device, baud):
                opened.append(device)
                if radio.closed:
                    raise FileNotFoundError(device)
                super().__init__(os.ttyname(slave), baud)
                radio.write(frames)

        messages = [item for item in REFERENCE if item["version"] == 2 and not item["signed"]]
        heartbeat = next(bytes.fromhex(m["hex"]) for m in messages if m["name"] == "HEARTBEAT" and m["fields"]["type"] != 6)
        status = next(bytes.fromhex(m["hex"]) for m in messages if m["name"] == "SYS_STATUS" and m["fields"]["battery_remaining"] == 63)
        frames = status + heartbeat
        reader = Drone({"x1": {"listen": f"serial://{path}?baud=57600", "connect_timeout_s": 3, "max_age_s": 30}})
        self.addCleanup(reader.close)
        connector = Mock()
        agent = Agent(connector, {"device_id": "test-radio"}, reader, 0.1)
        with patch("ousif_edge.protocols.mavlink.SerialPort", Radio):
            master, slave = os.openpty()
            self.addCleanup(os.close, slave)
            with os.fdopen(master, "wb", buffering=0) as radio:
                reader.connect()
                self.assertTrue(agent.step())
                self.assertEqual(connector.post.call_args.args[1]["payload"]["battery_percent"], 63.0)
            reader.thread.join(timeout=2)
            self.assertFalse(agent.step())  # unplugged
            self.assertFalse(agent.step())  # path still missing
            self.assertTrue(agent.lost)
            frames = heartbeat
            master, slave = os.openpty()
            self.addCleanup(os.close, slave)
            with os.fdopen(master, "wb", buffering=0) as radio:
                self.assertTrue(agent.step())
                self.assertFalse(agent.lost)
                reader.close()
        self.assertEqual(opened, [path, path, path])
        samples = [call.args[1] for call in connector.post.call_args_list if call.args[0] == "/telemetry"]
        self.assertEqual([sample["sequence"] for sample in samples], [1, 2])
        self.assertNotIn("battery_percent", samples[-1]["payload"])

    @unittest.skipUnless(sys.platform == "linux", "requires Linux pseudo-terminals")
    def test_silent_radio_reports_the_path_and_baud_and_restores_the_terminal(self):
        import termios

        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        path, previous = os.ttyname(slave), termios.tcgetattr(slave)
        reader = Drone({"x1": {"listen": f"serial://{path}?baud=115200", "connect_timeout_s": 0.1}})
        try:
            with self.assertRaisesRegex(DeviceLost, f"串口.*{path}.*115200"):
                reader.connect()
        finally:
            reader.close()
        self.assertEqual(termios.tcgetattr(slave), previous)

    @unittest.skipUnless(sys.platform == "linux", "requires Linux pseudo-terminals")
    def test_serial_matches_udp_sends_nothing_and_reports_unplug(self):
        import termios

        # Send the heartbeat last so that connect() waits for the other measurements too.
        items = [item for item in REFERENCE if item["version"] == 2 and not item["signed"]]
        frames = b"".join(bytes.fromhex(item["hex"]) for item in sorted(items, key=lambda item: item["name"] == "HEARTBEAT"))

        def datagram(address):
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
                sender.sendto(frames, address)

        udp = Drone({"x1": {"simulate": True}})
        self.addCleanup(udp.close)
        with patch("ousif_edge.sim.mavlink.Vehicle", side_effect=datagram):
            udp.connect()
        expected = udp.read()
        self.assertEqual(expected["battery_percent"], 63.0)

        master, slave = os.openpty()
        self.addCleanup(os.close, slave)
        reader = Drone({"x1": {"listen": f"serial://{os.ttyname(slave)}?baud=57600", "connect_timeout_s": 3, "max_age_s": 30}})
        self.addCleanup(reader.close)
        with os.fdopen(master, "wb", buffering=0) as radio:
            with ThreadPoolExecutor(max_workers=1) as pool:
                connection = pool.submit(reader.connect)
                while not connection.done() and termios.tcgetattr(slave)[4] != termios.B57600:
                    time.sleep(0.01)
                if not connection.done():
                    radio.write(frames[:5])
                    radio.write(frames[5:])
                connection.result()
            self.assertEqual(termios.tcgetattr(slave)[4:6], [termios.B57600, termios.B57600])
            self.assertEqual(reader.read(), expected)
            self.assertFalse(select.select([radio], [], [], 0)[0], "the radio received data")
        reader.thread.join(timeout=2)
        with self.assertRaisesRegex(DeviceLost, "串口"):
            reader.read()
        self.assertTrue(reader.reconnect)


WAIT_S = 0.5  # long enough for every message of the stand-in, which is made to send all of them five times per second


class ReaderTest(unittest.TestCase):
    """The reader against the stand-in for a flight controller."""

    def setUp(self):
        self.addCleanup(setattr, Vehicle, "slow_s", Vehicle.slow_s)
        Vehicle.slow_s = 0.2

    def reader(self, wait_s: float = WAIT_S, **settings) -> Drone:
        reader = Drone({"x1": {"simulate": True, **settings}})
        self.addCleanup(reader.close)
        reader.connect()
        time.sleep(wait_s)
        return reader

    def change(self, reader: Drone, **messages) -> dict:
        """Changes what the stand-in sends and returns the state that the reader then reports."""
        for name, fields in messages.items():
            if fields is None:
                reader.vehicle.values[name] = None
            else:
                reader.vehicle.values.setdefault(name, {}).update(fields)
        reader.latest.clear()
        time.sleep(WAIT_S)
        return reader.read()

    def test_the_state_has_the_common_names_units_and_axes(self):
        reader = self.reader(modes={"4": "HOLD"})
        state = reader.read()
        self.assertTrue(reader.simulated)
        self.assertEqual((state["battery_percent"], state["battery_voltage_v"], state["battery_temperature_c"]), (76.0, 15.92, 31.2))
        self.assertEqual(state["battery_current_a"], -12.5, "MAVLink counts the drawn current as positive, the common fields as negative")
        self.assertIs(state["charging"], False)
        self.assertAlmostEqual(state["position"]["latitude"], 22.5431, delta=0.001)
        self.assertEqual((state["position"]["altitude_m"], state["relative_altitude_m"]), (78.0, 30.0))
        self.assertEqual(state["position_m"][2], -30.0, "north, east, down")
        self.assertEqual(state["rpy_rad"][:2], [0.08, 0.03], "roll stays, pitch changes sign: nose down is positive in the common fields")
        self.assertAlmostEqual(math.degrees(-state["rpy_rad"][2]) % 360, state["heading_deg"], delta=1.5)
        self.assertAlmostEqual(state["speed_m_s"], 2.0, delta=0.02)
        self.assertAlmostEqual(state["body_velocity_m_s"][0], 2.0, delta=0.05)
        self.assertEqual((state["control_mode"], state["control_mode_text"], state["system_mode"], state["system_status"]), (4, "HOLD", "ARMED", "MAV_STATE_ACTIVE"))
        self.assertEqual((state["alert_codes"], state["warnings"]), ([], []))
        self.assertEqual((state["acme_landed_state"], state["acme_gps_fix"], state["acme_satellites"]), ("IN_AIR", "3D_FIX", 14))

    def test_what_the_vehicle_does_not_measure_is_left_out_and_never_replaced(self):
        reader = self.reader()
        state = self.change(reader, SYS_STATUS=dict(battery_remaining=-1, voltage_battery=0xFFFF, current_battery=-1), BATTERY_STATUS=None,
                            GPS_RAW_INT=dict(fix_type=1, satellites_visible=0xFF), EXTENDED_SYS_STATE=dict(landed_state=0),
                            GLOBAL_POSITION_INT=dict(hdg=0xFFFF), LOCAL_POSITION_NED=None, ATTITUDE=None)
        gone = {"battery_percent", "battery_voltage_v", "battery_current_a", "battery_temperature_c", "charging", "position", "relative_altitude_m",
                "position_m", "rpy_rad", "body_velocity_m_s", "control_mode_text", "acme_landed_state", "acme_satellites"}
        self.assertEqual(gone & set(state), set())
        self.assertEqual(state["warnings"], ["NO_POSITION_FIX"])
        self.assertEqual(state["heading_deg"] % 1, 0, "from VFR_HUD, which has whole degrees")
        self.assertAlmostEqual(state["speed_m_s"], 2.0, delta=0.02)

    def test_faults_become_alert_codes_and_warnings(self):
        reader = self.reader()
        state = self.change(reader, SYS_STATUS=dict(sensors_health=0x2F & ~0x24), BATTERY_STATUS=dict(charge_state=3, battery_remaining=9),
                            HEARTBEAT=dict(system_status=5, base_mode=81))
        self.assertEqual(state["alert_codes"], ["MAV_SYS_STATUS_SENSOR_3D_MAG", "MAV_SYS_STATUS_SENSOR_GPS"])
        self.assertEqual(state["warnings"], ["BATTERY_CRITICAL", "SYSTEM_CRITICAL"])
        self.assertEqual((state["battery_percent"], state["system_mode"], state["system_status"]), (9.0, "DISARMED", "MAV_STATE_CRITICAL"))
        self.assertIs(self.change(reader, BATTERY_STATUS=dict(charge_state=7, current_battery=-310))["charging"], True)
        self.assertEqual(reader.read()["battery_current_a"], 3.1)

    def test_a_silent_link_is_a_lost_device_and_old_values_are_not_repeated(self):
        reader = self.reader(max_age_s=0.6)
        reader.read()
        reader.vehicle.silent = True
        time.sleep(0.8)
        with self.assertRaisesRegex(DeviceLost, "0.6 秒没有收到飞控的心跳"):
            reader.read()
        reader.vehicle.silent = False
        time.sleep(WAIT_S)
        self.assertIn("battery_percent", reader.read())

    def test_one_vehicle_is_read_and_others_on_the_link_are_not_mixed_in(self):
        reader = self.reader()
        port = reader.transport.getsockname()[1]
        for system, component, kind in ((255, 190, "a ground station"), (1, 154, "a gimbal of the same vehicle")):
            other = Vehicle(("127.0.0.1", port), system=system, component=component)
            self.addCleanup(other.close)
            other.values["HEARTBEAT"].update(type=6 if system == 255 else 26, autopilot=8)
            other.values["SYS_STATUS"]["battery_remaining"] = 1
        time.sleep(WAIT_S)
        self.assertEqual(reader.read()["battery_percent"], 76.0, "neither is taken for the flight controller")
        second = Vehicle(("127.0.0.1", port), system=2)
        self.addCleanup(second.close)
        second.values["SYS_STATUS"]["battery_remaining"] = 41
        second.values["BATTERY_STATUS"] = None
        time.sleep(WAIT_S)
        with self.assertRaisesRegex(DeviceLost, "2 台设备（系统编号 1、2）.*system_id"):
            reader.read()
        reader.system = 2
        reader.latest.clear()
        time.sleep(WAIT_S)
        self.assertEqual(reader.read()["battery_percent"], 41.0)

    def test_mavlink_1_and_signed_frames_are_read_too(self):
        reader = self.reader(wait_s=0)
        for version, signed in ((1, False), (2, True)):
            reader.vehicle.version, reader.vehicle.signed = version, signed
            reader.latest.clear()
            time.sleep(WAIT_S)
            self.assertEqual(reader.read()["battery_voltage_v"], 15.92, f"MAVLink {version}, signed: {signed}")

    def test_the_reader_never_sends_anything(self):
        reader = self.reader()
        reader.read()
        reader.vehicle.socket.setblocking(False)
        with self.assertRaises(BlockingIOError, msg="a datagram arrived at the vehicle"):
            reader.vehicle.socket.recvfrom(1024)
        import ousif_edge.protocols.mavlink as module
        self.assertFalse([name for name in vars(module) if "encode" in name.lower() or "pack" == name], "the module has no encoder")
        self.assertNotIn("sendto", (EDGE / "ousif_edge/protocols/mavlink.py").read_text(encoding="utf-8"))

    @unittest.skipUnless(importlib.util.find_spec("pymavlink"), "needs pymavlink, the reference implementation: pip install pymavlink")
    def test_the_reference_implementation_reads_the_frames_of_the_stand_in(self):
        from pymavlink import mavutil

        link = mavutil.mavlink_connection("udpin:127.0.0.1:0")
        self.addCleanup(link.close)
        for version, signed in ((2, False), (1, False), (2, True)):
            vehicle = Vehicle(("127.0.0.1", link.port.getsockname()[1]))
            vehicle.version, vehicle.signed = version, signed
            seen, deadline = {}, time.monotonic() + 1.5
            while time.monotonic() < deadline:
                message = link.recv_match(blocking=True, timeout=0.2)
                if message is not None:
                    seen.setdefault(message.get_type(), message.to_dict())
            vehicle.close()
            self.assertEqual(sorted(seen), sorted(KNOWN), f"MAVLink {version}, signed: {signed}")
            self.assertEqual((seen["SYS_STATUS"]["voltage_battery"], seen["BATTERY_STATUS"]["voltages"][:4], seen["GPS_RAW_INT"]["satellites_visible"]), (15920, [3980] * 4, 14))

    def test_a_telemetry_server_is_only_read_and_found_again_after_it_restarts(self):
        source = Vehicle(("127.0.0.1", 9))  # only its frames are used
        source.silent = True
        self.addCleanup(source.close)
        server = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(server.close)
        received, drop, resume, done = [], threading.Event(), threading.Event(), threading.Event()

        def serve():
            for until in (drop, done):  # the first connection ends when the test says so; the second lasts to the end
                try:
                    client, _address = server.accept()
                except OSError:
                    return
                client.settimeout(0.05)
                while not until.is_set():
                    frames = {**source.values, **source.moving()}
                    try:
                        client.sendall(b"".join(source.frame(name, **fields) for name, fields in frames.items()))
                        received.append(client.recv(1024))
                    except socket.timeout:
                        pass
                    except OSError:
                        break
                    time.sleep(0.1)
                client.close()
                resume.wait()

        threading.Thread(target=serve, daemon=True).start()
        self.addCleanup(lambda: (drop.set(), resume.set(), done.set()))
        reader = Drone({"x1": {"listen": f"tcp://127.0.0.1:{server.getsockname()[1]}", "max_age_s": 1}})
        self.addCleanup(reader.close)
        reader.connect()
        self.assertFalse(reader.simulated)
        self.assertEqual(reader.read()["battery_percent"], 76.0)
        drop.set()  # the server goes away
        time.sleep(1.4)
        with self.assertRaises(DeviceLost):
            reader.read()
        resume.set()  # and comes back: the reader has to find it again by itself
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            try:
                self.assertEqual(reader.read()["battery_percent"], 76.0)
                break
            except DeviceLost:
                time.sleep(0.2)
        else:
            self.fail("the reader did not connect to the server again")
        self.assertEqual([data for data in received if data], [], "the reader wrote to the telemetry server")

    def test_settings_that_cannot_work_are_named(self):
        with self.assertRaisesRegex(ConfigError, "x1 一节"):
            Drone({})
        with self.assertRaisesRegex(ConfigError, "缺少 listen"):
            Drone({"x1": {}}).connect()
        taken = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.addCleanup(taken.close)
        taken.bind(("127.0.0.1", 0))
        with self.assertRaisesRegex(ConfigError, "端口可能被"):
            Drone({"x1": {"listen": f"udp://127.0.0.1:{taken.getsockname()[1]}"}}).connect()
        free = taken.getsockname()[1]
        taken.close()
        quiet = Drone({"x1": {"listen": f"udp://127.0.0.1:{free}", "connect_timeout_s": 0.3}})
        self.addCleanup(quiet.close)
        with self.assertRaisesRegex(DeviceLost, "0.3 秒内没有收到飞控的心跳"):
            quiet.connect()
        closed = socket.create_server(("127.0.0.1", 0))
        port = closed.getsockname()[1]
        closed.close()
        with self.assertRaisesRegex(DeviceLost, "连不上遥测服务器"):
            Drone({"x1": {"listen": f"tcp://127.0.0.1:{port}"}}).connect()


if __name__ == "__main__":
    unittest.main()
