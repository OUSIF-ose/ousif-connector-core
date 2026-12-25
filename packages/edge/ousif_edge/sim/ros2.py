"""Stands in for rclpy and for a robot that publishes the standard ROS 2 messages.

It offers the few functions of rclpy that a subscriber needs, and messages with the fields and the Python types of the
real ones: `byte` is bytes, an array of numbers is array.array. The robot drives a circle and moves an arm with six
joints. Tests change ROBOT to simulate a fault. A node can only subscribe; anything else raises an error.

As with DDS, a subscription receives only from a publisher that it is compatible with: a reliable subscription
nothing from a best-effort publisher, and one that asks for the kept value nothing from a publisher that keeps none.
The emergency stop is published the way many robots do it: once, when it changes, and kept for late joiners.
"""
from __future__ import annotations

import array
import math
import time
from types import SimpleNamespace as Message

ROBOT = {"percentage": 0.71, "voltage": 47.6, "current": -3.2, "temperature": 29.5, "power_supply_status": 2, "emergency_stop": False,
         "diagnostics": {"base/motor_left": (0, "ok"), "base/motor_right": (0, "ok"), "arm/controller": (0, "ok")}, "fix_status": 0, "silent": ()}
# topic: (message type, messages per second or None for "once and when it changes", reliable, kept for late joiners)
TOPICS = {"/battery_state": ("sensor_msgs/msg/BatteryState", 1.0, True, False), "/odom": ("nav_msgs/msg/Odometry", 20.0, False, False),
          "/fix": ("sensor_msgs/msg/NavSatFix", 1.0, True, False), "/joint_states": ("sensor_msgs/msg/JointState", 50.0, False, False),
          "/diagnostics": ("diagnostic_msgs/msg/DiagnosticArray", 1.0, True, False), "/emergency_stop": ("std_msgs/msg/Bool", None, True, True)}
JOINTS = [f"arm_joint_{number}" for number in range(1, 7)]
RADIUS_M, SPEED_M_S = 3.0, 0.5
STARTED = time.monotonic()

ReliabilityPolicy = Message(BEST_EFFORT="BEST_EFFORT", RELIABLE="RELIABLE")
DurabilityPolicy = Message(VOLATILE="VOLATILE", TRANSIENT_LOCAL="TRANSIENT_LOCAL")


def QoSProfile(**settings):
    return Message(**settings)


def get_message(name: str) -> str:
    if name not in {description[0] for description in TOPICS.values()}:
        raise ModuleNotFoundError(name)
    return name


def header(frame: str = ""):
    seconds = time.time()
    return Message(stamp=Message(sec=int(seconds), nanosec=int(seconds % 1 * 1e9)), frame_id=frame)


def sample(topic: str):
    """The message that the robot publishes on a topic right now."""
    elapsed = time.monotonic() - STARTED
    angle = elapsed * SPEED_M_S / RADIUS_M
    yaw = angle + math.pi / 2  # counter-clockwise around the origin, the nose along the track
    if topic == "/battery_state":
        return Message(header=header(), voltage=ROBOT["voltage"], temperature=ROBOT["temperature"], current=ROBOT["current"], charge=math.nan, capacity=math.nan,
                       design_capacity=40.0, percentage=ROBOT["percentage"], power_supply_status=ROBOT["power_supply_status"], power_supply_health=1,
                       power_supply_technology=2, present=True, cell_voltage=array.array("f"), cell_temperature=array.array("f"), location="base", serial_number="")
    if topic == "/odom":
        pose = Message(position=Message(x=RADIUS_M * math.cos(angle), y=RADIUS_M * math.sin(angle), z=0.0),
                       orientation=Message(x=0.0, y=0.0, z=math.sin(yaw / 2), w=math.cos(yaw / 2)))
        twist = Message(linear=Message(x=SPEED_M_S, y=0.0, z=0.0), angular=Message(x=0.0, y=0.0, z=SPEED_M_S / RADIUS_M))
        return Message(header=header("odom"), child_frame_id="base_link", pose=Message(pose=pose, covariance=[0.0] * 36), twist=Message(twist=twist, covariance=[0.0] * 36))
    if topic == "/fix":
        return Message(header=header("gps"), status=Message(status=ROBOT["fix_status"], service=1), latitude=22.5431 + RADIUS_M * math.sin(angle) / 111_320,
                       longitude=113.9530, altitude=41.7, position_covariance=[0.0] * 9, position_covariance_type=0)
    if topic == "/joint_states":
        positions = [0.4 * math.sin(elapsed / 3 + number) for number in range(len(JOINTS))]
        return Message(header=header(), name=list(JOINTS), position=array.array("d", positions), velocity=array.array("d"), effort=array.array("d"))
    if topic == "/diagnostics":
        status = [Message(level=bytes([code]), name=name, message=text, hardware_id="", values=[]) for name, (code, text) in ROBOT["diagnostics"].items()]
        return Message(header=header(), status=status)
    return Message(data=ROBOT["emergency_stop"])


class Node:
    def __init__(self, name: str):
        self.name, self.subscriptions, self.due, self.sent = name, [], {}, {}

    def get_topic_names_and_types(self):
        return [(topic, [description[0]]) for topic, description in TOPICS.items()]

    def get_publishers_info_by_topic(self, topic: str):
        if topic not in TOPICS or topic in ROBOT["silent"]:
            return []
        _kind, _rate, reliable, kept = TOPICS[topic]
        profile = Message(reliability=ReliabilityPolicy.RELIABLE if reliable else ReliabilityPolicy.BEST_EFFORT,
                          durability=DurabilityPolicy.TRANSIENT_LOCAL if kept else DurabilityPolicy.VOLATILE)
        return [Message(node_name="robot", topic_type=TOPICS[topic][0], qos_profile=profile)]

    def count_publishers(self, topic: str) -> int:
        return len(self.get_publishers_info_by_topic(topic))

    def create_subscription(self, message_type, topic, callback, qos_profile):
        _kind, _rate, reliable, kept = TOPICS[topic]
        compatible = (reliable or qos_profile.reliability == ReliabilityPolicy.BEST_EFFORT) and (kept or qos_profile.durability == DurabilityPolicy.VOLATILE)
        late_joiner = kept and qos_profile.durability == DurabilityPolicy.TRANSIENT_LOCAL  # only then the kept value is handed over
        self.subscriptions.append((topic, callback, compatible))
        self.due[topic] = time.monotonic() + (0.5 / TOPICS[topic][1] if TOPICS[topic][1] else 0)  # the next message is still to come
        self.sent[topic] = None if late_joiner or not kept else sample(topic)

    def destroy_node(self):
        self.subscriptions.clear()

    def __getattr__(self, name):
        raise AssertionError(f"a read-only reader must not use {name}")


def init(**_options):
    pass


def shutdown(**_options):
    pass


def create_node(name: str) -> Node:
    return Node(name)


def spin_once(node: Node, timeout_sec: float | None = None) -> None:
    """Runs the callback of one message that is due, as rclpy does, or waits until the timeout."""
    now = time.monotonic()
    waiting = []
    for number, (topic, callback, compatible) in enumerate(node.subscriptions):
        if not compatible or topic in ROBOT["silent"]:
            continue
        if TOPICS[topic][1] is None:  # published when it changes
            message = sample(topic)
            if message != node.sent[topic]:
                node.sent[topic] = message
                callback(message)
                return
        else:
            waiting.append((node.due[topic], number))
    waiting.sort()
    if waiting and waiting[0][0] <= now:
        topic, callback, _compatible = node.subscriptions[waiting[0][1]]
        node.due[topic] = max(node.due[topic] + 1 / TOPICS[topic][1], now - 0.25)  # a queue of five keeps little of the past
        callback(sample(topic))
    else:
        time.sleep(min(timeout_sec or 0.0, max(0.0, waiting[0][0] - now) if waiting else timeout_sec or 0.0))
