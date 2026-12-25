#!/usr/bin/env python3
"""Read-only edge agent for the Example Drone, a device that does not exist and speaks MAVLink.

It listens to the telemetry that the flight controller sends anyway and transmits nothing, so it cannot change who
controls the vehicle. `ousif-edge new <vendor> <model> --interface mavlink` copies this file.

    python3 drone_readonly.py --config config/drone.example.json --once
"""
import sys

# The package ousif-edge. To install it: https://github.com/OUSIF-ose/ousif-connector-core/tree/main/packages/edge
from ousif_edge import main
from ousif_edge.protocols.mavlink import MavlinkReader


class DroneReader(MavlinkReader):
    profile_id = "example-drone"  # same as in the Profile, starting with the vendor
    settings_key = "drone"  # the part of the configuration file with the settings of this reader

    def vendor_state(self, fresh) -> dict:
        """States that the common message set does not carry. Their names start with the vendor.

        fresh("ATTITUDE") returns the newest message of that kind, or None if it is older than max_age_s.
        """
        return {}


if __name__ == "__main__":
    sys.exit(main(DroneReader, "Example Drone 只读边缘代理：只接收飞控已经在发送的遥测，不发送任何报文"))
