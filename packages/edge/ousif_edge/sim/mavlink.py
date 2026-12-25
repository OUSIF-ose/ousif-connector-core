"""Stands in for a small multirotor: it sends the MAVLink telemetry of a flight controller by UDP and reads nothing.

It circles slowly at 30 m. Tests change `values` to simulate a fault and set `silent` to simulate a lost link.
"""
from __future__ import annotations

import math
import socket
import struct
import threading
import time

from ..protocols.mavlink import MESSAGES, checksum

IDS = {name: (number, extra, layout, names) for number, (name, extra, layout, names) in MESSAGES.items()}
HOME = (22.5431, 113.9530)  # degrees
RADIUS_M, SPEED_M_S, HEIGHT_M = 20.0, 2.0, 30.0


class Vehicle:
    slow_s = 1.0  # heartbeat, battery and the like are sent this often, as by a flight controller; tests shorten it

    def __init__(self, target: tuple, system: int = 1, component: int = 1, interval_s: float = 0.2):
        self.target, self.system, self.component, self.interval_s = target, system, component, interval_s
        self.version, self.signed, self.silent = 2, False, False
        # What a test may change. A message that is set to None is not sent.
        self.values: dict = {
            "HEARTBEAT": dict(custom_mode=4, type=2, autopilot=0, base_mode=128 + 64 + 16 + 1, system_status=4, mavlink_version=3),
            "SYS_STATUS": dict(sensors_present=0x2F, sensors_enabled=0x2F, sensors_health=0x2F, load=180, voltage_battery=15920, current_battery=1250,
                               drop_rate_comm=0, errors_comm=0, errors_count1=0, errors_count2=0, errors_count3=0, errors_count4=0, battery_remaining=76),
            "BATTERY_STATUS": dict(current_consumed=1840, energy_consumed=-1, temperature=3120, voltages=[3980] * 4 + [0xFFFF] * 6, current_battery=1250, id=0,
                                   battery_function=1, type=1, battery_remaining=76, time_remaining=0, charge_state=1),
            "GPS_RAW_INT": dict(time_usec=0, lat=0, lon=0, alt=0, eph=90, epv=140, vel=0, cog=0, fix_type=3, satellites_visible=14),
            "EXTENDED_SYS_STATE": dict(vtol_state=0, landed_state=2),
        }
        self.sequence = 0
        self.started = time.monotonic()
        self.socket = socket.socket(socket.AF_INET6 if ":" in target[0] else socket.AF_INET, socket.SOCK_DGRAM)
        self.stopping = threading.Event()
        self.thread = threading.Thread(target=self.run, name="ousif-sim-mavlink", daemon=True)
        self.thread.start()

    def frame(self, name: str, **fields) -> bytes:
        number, extra, layout, names = IDS[name]
        flat = [item for field in names for item in (fields[field[0]] if isinstance(field, tuple) else [fields[field]])]
        payload = struct.pack(layout, *flat)
        self.sequence = (self.sequence + 1) % 256
        if self.version == 1:
            base = struct.calcsize(layout[:layout.index("b") + 1]) if name in ("SYS_STATUS", "BATTERY_STATUS") else len(payload)
            payload = payload[:base]  # MAVLink 1 has no extension fields
            head = bytes([0xFE, len(payload), self.sequence, self.system, self.component, number])
        else:
            payload = payload.rstrip(b"\0") or b"\0"  # MAVLink 2 cuts zero bytes off the end
            head = bytes([0xFD, len(payload), 1 if self.signed else 0, 0, self.sequence, self.system, self.component]) + number.to_bytes(3, "little")
        body = head + payload
        frame = body + checksum(body[1:] + bytes([extra])).to_bytes(2, "little")
        return frame + bytes(13) if self.signed and self.version == 2 else frame

    def moving(self) -> dict:
        """The messages that change with the flight: a circle around HOME, flown clockwise."""
        elapsed = time.monotonic() - self.started
        angle = elapsed * SPEED_M_S / RADIUS_M
        north, east = RADIUS_M * math.cos(angle), RADIUS_M * math.sin(angle)
        v_north, v_east = -SPEED_M_S * math.sin(angle), SPEED_M_S * math.cos(angle)
        yaw = math.atan2(v_east, v_north)  # the nose points along the track
        boot_ms = int(elapsed * 1000) % 2**32
        latitude = int((HOME[0] + north / 111_320) * 1e7)
        longitude = int((HOME[1] + east / (111_320 * math.cos(math.radians(HOME[0])))) * 1e7)
        heading = int(math.degrees(yaw) % 360 * 100)
        return {
            "ATTITUDE": dict(time_boot_ms=boot_ms, roll=0.08, pitch=-0.03, yaw=yaw, rollspeed=0.0, pitchspeed=0.0, yawspeed=SPEED_M_S / RADIUS_M),
            "GLOBAL_POSITION_INT": dict(time_boot_ms=boot_ms, lat=latitude, lon=longitude, alt=int((48.0 + HEIGHT_M) * 1000), relative_alt=int(HEIGHT_M * 1000),
                                        vx=int(v_north * 100), vy=int(v_east * 100), vz=0, hdg=heading),
            "LOCAL_POSITION_NED": dict(time_boot_ms=boot_ms, x=north, y=east, z=-HEIGHT_M, vx=v_north, vy=v_east, vz=0.0),
            "VFR_HUD": dict(airspeed=SPEED_M_S, groundspeed=SPEED_M_S, alt=48.0 + HEIGHT_M, climb=0.0, heading=heading // 100, throttle=42),
        }

    def run(self) -> None:
        count = 0
        while not self.stopping.wait(self.interval_s):
            if self.silent:
                continue
            messages = self.moving()
            if count % max(1, round(self.slow_s / self.interval_s)) == 0:
                messages = {**self.values, **messages}
            count += 1
            # One datagram with everything that is due: flight controllers pack several frames into one, too.
            datagram = b"".join(self.frame(name, **{**fields, **(self.values.get(name) or {})}) for name, fields in messages.items()
                                if fields is not None and not (name in self.values and self.values[name] is None))
            try:
                self.socket.sendto(datagram, self.target)
            except OSError:
                pass  # the reader has gone

    def close(self) -> None:
        self.stopping.set()
        self.thread.join(timeout=2)
        self.socket.close()
