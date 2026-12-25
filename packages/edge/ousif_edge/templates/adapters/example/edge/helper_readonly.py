#!/usr/bin/env python3
"""Read-only edge agent for the Example Helper, a device that does not exist and publishes standard ROS 2 messages.

It creates one node that only subscribes: no publisher, no service client, no action client. So it cannot send a
command. `ousif-edge new <vendor> <model> --interface ros2` copies this file. Source the ROS 2 environment first:

    source /opt/ros/<release>/setup.bash
    python3 helper_readonly.py --config config/helper.example.json --once
"""
import sys

# The package ousif-edge. To install it: https://github.com/OUSIF-ose/ousif-connector-core/tree/main/packages/edge
from ousif_edge import main
from ousif_edge.protocols.ros2 import Ros2Reader


class HelperReader(Ros2Reader):
    profile_id = "example-helper"  # same as in the Profile, starting with the vendor
    settings_key = "helper"  # the part of the configuration file with the settings of this reader
    # Topics with messages of the vendor: a name of your choice and the message type. The topic itself goes into
    # "topics" of the configuration file under the same name, for example {"mode": "acme_msgs/msg/Mode"}.
    more_topics: dict = {}

    def vendor_state(self, fresh) -> dict:
        """States that the standard messages do not carry. Their names start with the vendor.

        fresh("mode") returns the newest message of a topic named above, or None if it is older than max_age_s.
        """
        return {}


if __name__ == "__main__":
    sys.exit(main(HelperReader, "Example Helper 只读边缘代理：只订阅状态话题，不发布话题，不调用服务"))
