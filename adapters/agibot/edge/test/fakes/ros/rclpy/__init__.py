"""Stands in for rclpy in tests: publishes the three state topics, and refuses publishers and service clients."""
import itertools
from types import SimpleNamespace as Message

TYPES = {
    "/aima/hal/pmu/state": ["aimdk_msgs/msg/PmuState"],
    "/aima/sm/system_state": ["aimdk_msgs/msg/SmSystemState"],
    "/aima/hds/alert_code_list": ["aimdk_msgs/msg/AlertCodeArray"],
}
SAMPLES = {
    "/aima/hal/pmu/state": Message(battery_info=Message(battery_remaining_capacity_percentage=88, battery_temperature=31.25, battery_pack_voltage=50.4)),
    "/aima/sm/system_state": Message(header=Message(), cur_state="Business", cur_status=Message(value=1)),
    "/aima/hds/alert_code_list": Message(header=Message(), alert_codes=[Message(code="A-052")]),
}


class Node:
    def __init__(self, name):
        self.name, self.subscriptions = name, []

    def get_topic_names_and_types(self):
        return list(TYPES.items())

    def create_subscription(self, message_type, topic, callback, qos):
        assert qos.reliability == "BEST_EFFORT"
        self.subscriptions.append((topic, callback))
        self.turn = itertools.cycle(range(len(self.subscriptions)))

    def __getattr__(self, name):
        raise AssertionError(f"the read-only agent used {name}")

    def destroy_node(self):
        pass


def init():
    pass


def shutdown():
    pass


def create_node(name):
    return Node(name)


def spin_once(node, timeout_sec=None):
    if node.subscriptions:
        topic, callback = node.subscriptions[next(node.turn)]
        if topic in SAMPLES:
            callback(SAMPLES[topic])
