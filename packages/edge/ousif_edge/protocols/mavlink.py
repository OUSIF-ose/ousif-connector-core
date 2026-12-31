"""Read-only reader for devices that speak MAVLink: flight controllers with ArduPilot or PX4, and what follows them.

It listens to the telemetry that the flight controller sends anyway and transmits nothing: no heartbeat, no request for
data streams, no command. The decoder below knows a handful of telemetry messages of the common message set, and this
module has no encoder, so it cannot produce a MAVLink frame at all. Standard library only.

Have the telemetry forwarded to the lab computer, for example by mavlink-router, MAVProxy (--out) or the ground station:

    "listen": "udp://0.0.0.0:14550"     waits for datagrams on this port
    "listen": "tcp://192.168.1.10:5760" connects to a telemetry server and only reads

On Linux a serial radio can be read directly instead:

    "listen": "serial:///dev/ttyUSB0?baud=57600"
"""
from __future__ import annotations

import math
import os
import re
import select
import socket
import struct
import sys
import threading
import time
from urllib.parse import urlsplit

from .. import ConfigError, DeviceLost
from . import ProtocolReader

# id: (name, CRC_EXTRA, layout on the wire, field names). The layouts are those of the common message set; extension
# fields that the reader does not use are left out. An array is written as one name with a count.
MESSAGES = {
    0: ("HEARTBEAT", 50, "<IBBBBB", ("custom_mode", "type", "autopilot", "base_mode", "system_status", "mavlink_version")),
    1: ("SYS_STATUS", 124, "<IIIHHhHHHHHHb", ("sensors_present", "sensors_enabled", "sensors_health", "load", "voltage_battery", "current_battery",
                                             "drop_rate_comm", "errors_comm", "errors_count1", "errors_count2", "errors_count3", "errors_count4", "battery_remaining")),
    24: ("GPS_RAW_INT", 24, "<QiiiHHHHBB", ("time_usec", "lat", "lon", "alt", "eph", "epv", "vel", "cog", "fix_type", "satellites_visible")),
    30: ("ATTITUDE", 39, "<Iffffff", ("time_boot_ms", "roll", "pitch", "yaw", "rollspeed", "pitchspeed", "yawspeed")),
    32: ("LOCAL_POSITION_NED", 185, "<Iffffff", ("time_boot_ms", "x", "y", "z", "vx", "vy", "vz")),
    33: ("GLOBAL_POSITION_INT", 104, "<IiiiihhhH", ("time_boot_ms", "lat", "lon", "alt", "relative_alt", "vx", "vy", "vz", "hdg")),
    74: ("VFR_HUD", 20, "<ffffhH", ("airspeed", "groundspeed", "alt", "climb", "heading", "throttle")),
    147: ("BATTERY_STATUS", 154, "<iih10HhBBBbiB", ("current_consumed", "energy_consumed", "temperature", ("voltages", 10), "current_battery", "id",
                                                    "battery_function", "type", "battery_remaining", "time_remaining", "charge_state")),
    245: ("EXTENDED_SYS_STATE", 130, "<BB", ("vtol_state", "landed_state")),
}
SYSTEM_STATUS = ("MAV_STATE_UNINIT", "MAV_STATE_BOOT", "MAV_STATE_CALIBRATING", "MAV_STATE_STANDBY", "MAV_STATE_ACTIVE", "MAV_STATE_CRITICAL",
                 "MAV_STATE_EMERGENCY", "MAV_STATE_POWEROFF", "MAV_STATE_FLIGHT_TERMINATION")
LANDED_STATE = (None, "ON_GROUND", "IN_AIR", "TAKEOFF", "LANDING")  # 0 is "undefined"
FIX_TYPE = ("NO_GPS", "NO_FIX", "2D_FIX", "3D_FIX", "DGPS", "RTK_FLOAT", "RTK_FIXED", "STATIC", "PPP")
SENSORS = ("3D_GYRO", "3D_ACCEL", "3D_MAG", "ABSOLUTE_PRESSURE", "DIFFERENTIAL_PRESSURE", "GPS", "OPTICAL_FLOW", "VISION_POSITION", "LASER_POSITION",
           "EXTERNAL_GROUND_TRUTH", "ANGULAR_RATE_CONTROL", "ATTITUDE_STABILIZATION", "YAW_POSITION", "Z_ALTITUDE_CONTROL", "XY_POSITION_CONTROL",
           "MOTOR_OUTPUTS", "RC_RECEIVER", "3D_GYRO2", "3D_ACCEL2", "3D_MAG2", "GEOFENCE", "AHRS", "TERRAIN", "REVERSE_MOTOR", "LOGGING", "BATTERY",
           "PROXIMITY", "SATCOM", "PREARM_CHECK", "OBSTACLE_AVOIDANCE", "PROPULSION")  # bit 0 to bit 30 of MAV_SYS_STATUS_SENSOR
BATTERY_WARNINGS = {2: "BATTERY_LOW", 3: "BATTERY_CRITICAL", 4: "BATTERY_EMERGENCY", 5: "BATTERY_FAILED", 6: "BATTERY_UNHEALTHY"}
ARMED, CHARGING, GROUND_STATION, NO_AUTOPILOT = 128, 7, 6, 8  # MAV_MODE_FLAG_SAFETY_ARMED, MAV_BATTERY_CHARGE_STATE_CHARGING, MAV_TYPE_GCS, MAV_AUTOPILOT_INVALID

_CRC = []
for _byte in range(256):
    _value = _byte
    for _bit in range(8):
        _value = (_value >> 1) ^ 0x8408 if _value & 1 else _value >> 1
    _CRC.append(_value)


def checksum(data: bytes, crc: int = 0xFFFF) -> int:
    """CRC-16/MCRF4XX, which MAVLink calls X.25."""
    for byte in data:
        crc = (crc >> 8) ^ _CRC[(crc ^ byte) & 0xFF]
    return crc


def decode(layout: str, names: tuple, payload: bytes) -> dict:
    """The fields of a payload. MAVLink 2 cuts zero bytes off the end, and MAVLink 1 sends no extension fields: both read as 0."""
    size = struct.calcsize(layout)
    values = iter(struct.unpack(layout, payload[:size].ljust(size, b"\0")))
    fields = {}
    for name in names:
        if isinstance(name, tuple):
            fields[name[0]] = [next(values) for _index in range(name[1])]
        else:
            fields[name] = next(values)
    return fields


class Parser:
    """Finds MAVLink 1 and 2 frames in a stream of bytes and yields (system, component, name, fields) for the known ones."""

    def __init__(self):
        self.buffer = bytearray()

    def feed(self, data: bytes, final: bool = False):
        """`final` says that no byte follows, as at the end of a datagram."""
        self.buffer += data
        while True:
            start = next((index for index, byte in enumerate(self.buffer) if byte in (0xFD, 0xFE)), None)
            if start is None:
                self.buffer.clear()
                return
            del self.buffer[:start]
            second = self.buffer[0] == 0xFD
            head = 10 if second else 6
            total = head if len(self.buffer) < head else head + self.buffer[1] + 2 + (13 if second and self.buffer[2] & 0x01 else 0)
            if len(self.buffer) < total:
                if not final:
                    return  # the rest of the frame is still to come
                del self.buffer[:1]  # it never will: this was not the start of a frame
                continue
            length = self.buffer[1]
            frame = bytes(self.buffer[:total])
            if second:
                unknown_flags, system, component, message = frame[2] & ~0x01, frame[5], frame[6], int.from_bytes(frame[7:10], "little")
            else:
                unknown_flags, system, component, message = 0, frame[3], frame[4], frame[5]
            known = MESSAGES.get(message)
            if known and not unknown_flags:
                name, extra, layout, names = known
                if checksum(frame[1:head + length] + bytes([extra])) != int.from_bytes(frame[head + length:head + length + 2], "little"):
                    del self.buffer[:1]  # not a frame after all, or a damaged one: look for the next start
                    continue
                yield system, component, name, decode(layout, names, frame[head:head + length])
            else:
                # A frame of another kind cannot be checked without its CRC_EXTRA. It is skipped by its length if the next
                # frame starts right behind it; otherwise it was not a frame.
                if len(self.buffer) == total and not final:
                    return
                if len(self.buffer) > total and self.buffer[total] not in (0xFD, 0xFE):
                    del self.buffer[:1]
                    continue
            del self.buffer[:total]


def endpoint(text: str) -> tuple[str, str, int]:
    """(kind, host, port) for a network source or ("serial", device path, baud rate)."""
    try:
        parts = urlsplit(text)
        if parts.scheme in ("udp", "tcp") and parts.hostname and parts.port and not parts.path.strip("/"):
            return parts.scheme, parts.hostname, parts.port
        if parts.scheme == "serial" and not parts.netloc and not parts.fragment:
            baud = re.fullmatch(r"baud=([1-9][0-9]{0,6})", parts.query)
            if baud and parts.path.startswith("/dev/") and not parts.path.endswith("/") and ".." not in parts.path.split("/"):
                return "serial", parts.path, int(baud[1])
    except ValueError:
        pass
    raise ConfigError(f"listen 写成 udp://地址:端口、tcp://地址:端口 或 serial:///dev/ttyUSB0?baud=57600（Linux），现在是 {text!r}")


class SerialPort:
    """A read-only byte stream with the same half-second receive timeout as the sockets."""

    def __init__(self, path: str, baud: int):
        if sys.platform != "linux":
            raise ConfigError("只有 Linux 支持直接读取串口。请用转发程序将遥测转到 UDP 或 TCP 端口")
        import termios

        speed = getattr(termios, f"B{baud}", None)
        if speed is None:
            raise ConfigError(f"listen 中的串口波特率 {baud} 不受支持")
        self.fd = os.open(path, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
        try:
            self.original = termios.tcgetattr(self.fd)
            cc = self.original[6].copy()
            cc[termios.VMIN], cc[termios.VTIME] = 1, 0
            # Raw 8N1. In particular, no terminal echo, line editing or software flow control.
            flags = termios.CS8 | termios.CLOCAL | termios.CREAD
            termios.tcsetattr(self.fd, termios.TCSANOW, [0, 0, flags, 0, speed, speed, cc])
        except termios.error as error:
            os.close(self.fd)
            raise DeviceLost(f"无法设置串口 {path}：{error}") from None
        self.poller = select.poll()
        self.poller.register(self.fd, select.POLLIN)

    def recv(self, size: int) -> bytes:
        if not self.poller.poll(500):
            raise socket.timeout
        return os.read(self.fd, size)

    def close(self) -> None:
        import termios

        try:
            termios.tcsetattr(self.fd, termios.TCSANOW, self.original)
        except termios.error:
            pass  # the radio may have been unplugged
        finally:
            os.close(self.fd)


def body_velocity(north: float, east: float, down: float, roll: float, pitch: float, yaw: float) -> list[float]:
    """A velocity in north-east-down axes as [forward, left, up] of the vehicle."""
    cr, sr, cp, sp, cy, sy = math.cos(roll), math.sin(roll), math.cos(pitch), math.sin(pitch), math.cos(yaw), math.sin(yaw)
    forward = cp * cy * north + cp * sy * east - sp * down
    right = (sr * sp * cy - cr * sy) * north + (sr * sp * sy + cr * cy) * east + sr * cp * down
    below = (cr * sp * cy + sr * sy) * north + (cr * sp * sy - sr * cy) * east + cr * cp * down
    return [round(forward, 3), round(-right, 3), round(-below, 3)]


class MavlinkReader(ProtocolReader):
    """Subclass it with profile_id and settings_key. Settings: listen, system_id, component_id, max_age_s, connect_timeout_s, modes, simulate."""

    source = "mavlink-common"

    def __init__(self, config: dict):
        super().__init__(config)
        self.max_age_s = float(self.setting("max_age_s", 3))
        self.component = int(self.setting("component_id", 1))  # 1 is the flight controller; cameras and gimbals have other numbers
        self.system = None if self.settings.get("system_id") is None else int(self.settings["system_id"])
        self.modes = {str(code): str(name) for code, name in self.setting("modes", {}).items()}
        self.stopping = threading.Event()
        self.failure: str | None = None
        self.transport = self.thread = self.vehicle = None

    def connect(self) -> None:
        self.stopping.clear()
        self.failure = None
        if self.setting("simulate", False):
            from ..sim.mavlink import Vehicle
            kind, host, port = "udp", "127.0.0.1", 0
        else:
            kind, host, port = endpoint(self.setting("listen"))
        try:
            if kind == "serial":
                # Reopen the configured path on lost heartbeats too. A replacement
                # radio may already be there while the old descriptor is silent.
                self.reconnect = True
                self.transport = SerialPort(host, port)
            elif kind == "udp":
                self.transport = socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET, socket.SOCK_DGRAM)
                self.transport.bind((host, port))
            else:
                self.transport = socket.create_connection((host, port), timeout=float(self.setting("connect_timeout_s", 10)))
        except OSError as error:
            if kind == "serial":
                if isinstance(error, PermissionError):
                    raise ConfigError(f"没有权限读取串口 {host}。请检查设备的访问权限和当前用户的组（如 dialout）") from None
                raise DeviceLost(f"打不开串口 {host}：{error}") from None
            if kind == "udp":
                self.transport.close()
                self.transport = None
                raise ConfigError(f"不能在 {host}:{port} 上接收遥测：{error}。端口可能被地面站或另一个代理占用") from None
            raise DeviceLost(f"连不上遥测服务器 {host}:{port}：{error}") from None
        if kind != "serial":
            self.transport.settimeout(0.5)
        if kind == "udp":
            port = self.transport.getsockname()[1]
        if self.setting("simulate", False):
            self.simulated = True
            self.vehicle = Vehicle((host, port))
        self.thread = threading.Thread(target=self.receive, args=(kind, (host, port)), name="ousif-mavlink", daemon=True)
        self.thread.start()
        timeout_s = float(self.setting("connect_timeout_s", 10))
        deadline = time.monotonic() + timeout_s
        while not self.vehicles():
            if self.failure:
                raise DeviceLost(self.failure)
            if time.monotonic() > deadline:
                check = f"串口 {host} 和波特率 {port}" if kind == "serial" else f"遥测是否转发到了 {host}:{port}"
                raise DeviceLost(f"{timeout_s:g} 秒内没有收到飞控的心跳。核对{check}，以及 system_id、component_id")
            time.sleep(0.05)

    def receive(self, kind: str, address: tuple) -> None:
        """Runs in its own thread until close(): reads, decodes and keeps the newest message of each kind."""
        parser = Parser()
        while not self.stopping.is_set():
            try:
                if kind == "udp":
                    parser = Parser()  # a datagram holds whole frames; nothing is carried over from one sender to another
                    data = self.transport.recvfrom(65535)[0]
                else:
                    data = self.transport.recv(65535)
                    if not data:
                        raise ConnectionError("串口已断开" if kind == "serial" else "遥测服务器关闭了连接")
            except socket.timeout:
                continue
            except OSError as error:
                if self.stopping.is_set():
                    return
                if kind == "serial":
                    self.failure = f"读取串口 {address[0]} 出错：{error}"
                    return
                if kind == "udp":
                    self.failure = f"接收遥测出错：{error}"
                    return
                self.transport.close()
                while not self.stopping.wait(2):  # the same server again, every two seconds
                    try:
                        self.transport = socket.create_connection(address, timeout=3)
                        self.transport.settimeout(0.5)
                        parser = Parser()
                        break
                    except OSError:
                        continue
                continue
            for system, component, name, fields in parser.feed(data, final=kind == "udp"):
                if component != self.component or self.system not in (None, system):
                    continue
                if name == "HEARTBEAT" and (fields["type"] == GROUND_STATION or fields["autopilot"] == NO_AUTOPILOT):
                    continue
                if name == "BATTERY_STATUS" and fields["id"] != 0:
                    continue  # the first battery; a vehicle with several needs vendor_state()
                self.latest.put((system, name), fields)

    def vehicles(self) -> list[int]:
        return sorted(system for system, name in self.latest.keys(self.max_age_s) if name == "HEARTBEAT")

    def read(self) -> dict:
        if self.failure:
            raise DeviceLost(self.failure)
        vehicles = self.vehicles()
        if not vehicles:
            raise DeviceLost(f"超过 {self.max_age_s:g} 秒没有收到飞控的心跳")
        if len(vehicles) > 1:
            raise DeviceLost(f"链路上有 {len(vehicles)} 台设备（系统编号 {'、'.join(map(str, vehicles))}）。在配置里用 system_id 写明读哪一台")
        system = vehicles[0]

        def fresh(name: str):
            return self.latest.get((system, name), self.max_age_s)

        heartbeat, status, battery, position = fresh("HEARTBEAT"), fresh("SYS_STATUS"), fresh("BATTERY_STATUS"), fresh("GLOBAL_POSITION_INT")
        attitude, local, hud, gps, extended = fresh("ATTITUDE"), fresh("LOCAL_POSITION_NED"), fresh("VFR_HUD"), fresh("GPS_RAW_INT"), fresh("EXTENDED_SYS_STATE")
        state: dict = {"warnings": []}

        # MAVLink marks a value that the vehicle does not measure with -1 or the largest number of its type: such a field is left out.
        percent = next((message["battery_remaining"] for message in (battery, status) if message and message["battery_remaining"] >= 0), None)
        if percent is not None:
            state["battery_percent"] = float(percent)
        if status and status["voltage_battery"] != 0xFFFF:
            state["battery_voltage_v"] = round(status["voltage_battery"] / 1000, 3)
        current = next((message["current_battery"] for message in (battery, status) if message and message["current_battery"] != -1), None)
        if current is not None:
            state["battery_current_a"] = round(-current / 100, 2)  # MAVLink counts the current drawn from the battery as positive
        if battery and battery["temperature"] != 0x7FFF:
            state["battery_temperature_c"] = round(battery["temperature"] / 100, 2)
        if battery and battery["charge_state"]:
            state["charging"] = battery["charge_state"] == CHARGING
            if battery["charge_state"] in BATTERY_WARNINGS:
                state["warnings"].append(BATTERY_WARNINGS[battery["charge_state"]])

        no_fix = bool(gps) and gps["fix_type"] < 2
        if no_fix:
            state["warnings"].append("NO_POSITION_FIX")
        if position and not no_fix and (position["lat"], position["lon"]) != (0, 0):
            state["position"] = {"latitude": round(position["lat"] / 1e7, 7), "longitude": round(position["lon"] / 1e7, 7), "altitude_m": round(position["alt"] / 1000, 2)}
            state["relative_altitude_m"] = round(position["relative_alt"] / 1000, 2)
        if position and position["hdg"] != 0xFFFF:
            state["heading_deg"] = round(position["hdg"] / 100, 2)
        elif hud:
            state["heading_deg"] = float(hud["heading"] % 360)
        if local:
            state["position_m"] = [round(local["x"], 3), round(local["y"], 3), round(local["z"], 3)]  # north, east, down from the local origin
        velocity = [local[axis] for axis in ("vx", "vy", "vz")] if local else [position[axis] / 100 for axis in ("vx", "vy", "vz")] if position else None
        if velocity:
            state["speed_m_s"] = round(math.hypot(velocity[0], velocity[1]), 3)
        elif hud:
            state["speed_m_s"] = round(hud["groundspeed"], 3)
        if attitude:
            # MAVLink: X forward, Y right, Z down. Common state fields: X forward, Y left, Z up. Roll stays; pitch and yaw change sign.
            state["rpy_rad"] = [round(attitude["roll"], 4), round(-attitude["pitch"], 4), round(-attitude["yaw"], 4)]
            if velocity:
                state["body_velocity_m_s"] = body_velocity(*velocity, attitude["roll"], attitude["pitch"], attitude["yaw"])

        state["control_mode"] = heartbeat["custom_mode"]
        if str(heartbeat["custom_mode"]) in self.modes:
            state["control_mode_text"] = self.modes[str(heartbeat["custom_mode"])]
        state["system_mode"] = "ARMED" if heartbeat["base_mode"] & ARMED else "DISARMED"
        known = heartbeat["system_status"] < len(SYSTEM_STATUS)
        state["system_status"] = SYSTEM_STATUS[heartbeat["system_status"]] if known else heartbeat["system_status"]
        if state["system_status"] in ("MAV_STATE_CRITICAL", "MAV_STATE_EMERGENCY", "MAV_STATE_FLIGHT_TERMINATION"):
            state["warnings"].append(state["system_status"].replace("MAV_STATE", "SYSTEM"))
        if status:
            failed = status["sensors_present"] & status["sensors_enabled"] & ~status["sensors_health"]
            state["alert_codes"] = [f"MAV_SYS_STATUS_SENSOR_{name}" for bit, name in enumerate(SENSORS) if failed >> bit & 1]
        if extended and 0 < extended["landed_state"] < len(LANDED_STATE):
            state[self.prefix + "landed_state"] = LANDED_STATE[extended["landed_state"]]
        if gps:
            if gps["fix_type"] < len(FIX_TYPE):
                state[self.prefix + "gps_fix"] = FIX_TYPE[gps["fix_type"]]
            if gps["satellites_visible"] != 0xFF:
                state[self.prefix + "satellites"] = gps["satellites_visible"]
        state.update(self.vendor_state(fresh))
        return state

    def close(self) -> None:
        self.stopping.set()
        if self.vehicle is not None:
            self.vehicle.close()
            self.vehicle = None
        serial = isinstance(self.transport, SerialPort)
        if self.transport is not None and not serial:
            self.transport.close()
        if self.thread is not None:
            self.thread.join(timeout=3)
        if serial:  # do not release a file descriptor while the reader might still poll it
            self.transport.close()
        self.transport = self.thread = None
        self.latest.clear()
