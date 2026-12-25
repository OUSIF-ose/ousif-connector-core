"""Writes mavlink-frames.json: frames encoded by pymavlink, the reference implementation, with the values they carry.

The tests decode these frames with the reader's own decoder and compare. Run it again when the message table of
ousif_edge/protocols/mavlink.py changes:

    pip install pymavlink
    python3 packages/edge/test/fixtures/make_mavlink_frames.py
"""
import inspect
import json
from pathlib import Path

import pymavlink
from pymavlink.dialects.v10 import common as first
from pymavlink.dialects.v20 import common as second

MESSAGES = [
    ("heartbeat", dict(type=2, autopilot=3, base_mode=209, custom_mode=5, system_status=4, mavlink_version=3)),
    ("heartbeat", dict(type=6, autopilot=8, base_mode=0, custom_mode=0, system_status=4, mavlink_version=3)),  # a ground station
    ("sys_status", dict(onboard_control_sensors_present=0x1200002F, onboard_control_sensors_enabled=0x1200002F, onboard_control_sensors_health=0x1200000F,
                        load=412, voltage_battery=22870, current_battery=1834, battery_remaining=63, drop_rate_comm=0, errors_comm=0,
                        errors_count1=0, errors_count2=0, errors_count3=0, errors_count4=0)),
    ("sys_status", dict(onboard_control_sensors_present=0, onboard_control_sensors_enabled=0, onboard_control_sensors_health=0, load=0, voltage_battery=65535,
                        current_battery=-1, battery_remaining=-1, drop_rate_comm=0, errors_comm=0, errors_count1=0, errors_count2=0, errors_count3=0, errors_count4=0)),
    ("gps_raw_int", dict(time_usec=1_734_000_000_123_456, fix_type=3, lat=225431234, lon=1139530456, alt=78_120, eph=85, epv=130, vel=215, cog=27_512,
                         satellites_visible=17)),
    ("attitude", dict(time_boot_ms=123_456, roll=0.0625, pitch=-0.125, yaw=2.5, rollspeed=0.01, pitchspeed=-0.02, yawspeed=0.03)),
    ("local_position_ned", dict(time_boot_ms=123_456, x=12.5, y=-7.25, z=-30.0, vx=1.5, vy=-0.5, vz=0.25)),
    ("global_position_int", dict(time_boot_ms=123_456, lat=-338_688_000, lon=1_512_093_000, alt=78_120, relative_alt=30_050, vx=-150, vy=75, vz=-20, hdg=35_999)),
    ("global_position_int", dict(time_boot_ms=0, lat=0, lon=0, alt=0, relative_alt=0, vx=0, vy=0, vz=0, hdg=65535)),  # zero bytes are cut off the end
    ("vfr_hud", dict(airspeed=12.5, groundspeed=11.75, heading=271, throttle=48, alt=78.5, climb=-0.5)),
    ("battery_status", dict(id=0, battery_function=1, type=1, temperature=3120, voltages=[4010, 4005, 3998, 4012, 4001, 3999] + [65535] * 4, current_battery=1834,
                            current_consumed=2210, energy_consumed=180_000, battery_remaining=63, time_remaining=840, charge_state=7)),
    ("battery_status", dict(id=1, battery_function=0, type=0, temperature=32767, voltages=[65535] * 10, current_battery=-1, current_consumed=-1,
                            energy_consumed=-1, battery_remaining=-1)),
    ("extended_sys_state", dict(vtol_state=0, landed_state=2)),
    ("statustext", dict(severity=4, text=b"a message that the reader does not know")),
]
RENAMED = {"onboard_control_sensors_present": "sensors_present", "onboard_control_sensors_enabled": "sensors_enabled", "onboard_control_sensors_health": "sensors_health"}

frames = []
for dialect, version, signed in ((first, 1, False), (second, 2, False), (second, 2, True)):
    link = dialect.MAVLink(None, srcSystem=7, srcComponent=1)
    if signed:
        link.signing.secret_key = bytes(range(32))
        link.signing.sign_outgoing = True
        link.signing.link_id = 0
        link.signing.timestamp = 1
    for name, values in MESSAGES:
        kind = getattr(dialect, f"MAVLink_{name}_message")
        accepted = inspect.signature(kind.__init__).parameters
        message = kind(**{field: value for field, value in values.items() if field in accepted})
        packed = message.pack(link)
        # MAVLink 1 has no extension fields: the reader gets 0 for them.
        fields = {RENAMED.get(field, field): value if field in accepted else 0 for field, value in values.items() if not isinstance(value, bytes)}
        frames.append({"name": name.upper(), "version": version, "signed": signed, "system": 7, "component": 1, "hex": bytes(packed).hex(), "fields": fields})

target = Path(__file__).with_name("mavlink-frames.json")
target.write_text(json.dumps({"made_with": f"pymavlink {pymavlink.__version__}", "frames": frames}, indent=1) + "\n", encoding="utf-8")
print(f"{len(frames)} frames written to {target}")
