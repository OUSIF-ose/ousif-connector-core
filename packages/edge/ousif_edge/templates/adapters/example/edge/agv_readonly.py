#!/usr/bin/env python3
"""Read-only edge agent for the Example AGV, a device that does not exist and follows VDA 5050.

It subscribes to the state that the vehicle publishes to its MQTT broker anyway and publishes nothing, so it cannot
send an order or an instant action. `ousif-edge new <vendor> <model> --interface vda5050` copies this file.

    python3 agv_readonly.py --config config/agv.example.json --once
"""
import sys

# The package ousif-edge. To install it: https://github.com/OUSIF-ose/ousif-connector-core/tree/main/packages/edge
from ousif_edge import main
from ousif_edge.protocols.vda5050 import Vda5050Reader


class AgvReader(Vda5050Reader):
    profile_id = "example-agv"  # same as in the Profile, starting with the vendor
    settings_key = "agv"  # the part of the configuration file with the settings of this reader

    def vendor_state(self, fresh) -> dict:
        """States that the reader does not take from the messages by itself. Their names start with the vendor.

        fresh("state") returns the newest state message as a dictionary, or None if there is no current one.
        """
        return {}


if __name__ == "__main__":
    sys.exit(main(AgvReader, "Example AGV 只读边缘代理：只订阅车辆已经在发布的状态，不发布任何消息"))
