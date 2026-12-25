"""Stands in for rclpy and for a robot that publishes the standard ROS 2 messages.

It offers the few functions of rclpy that a subscriber needs, and messages with the fields and the Python types of the
real ones: `byte` is bytes, an array of numbers is array.array. The robot drives a circle and moves an arm with six
joints. Tests change ROBOT to simulate a fault. A node can only subscribe; anything else raises an error.
"""
from __future__ import annotations

import array
import math
import time
from types import SimpleNamespace as Message

ROBOT = {"percentage": 0.71, "voltage": 47.6, "current": -3.2, "temperature": 29.5, "power_supply_status": 2, "emergency_stop": False,
         "diagnostics": {"base/motor_left": (0, "ok"), "base/motor_right": (0, "ok"), "arm/controller": (0, "ok")}, "fix_status": 0, "silent": ()}
TOPICS = {"/battery_state": ("sensor_msgs/msg/BatteryState", 1.0), "/odom": ("nav_msgs/msg/Odometry", 20.0), "/fix": ("sensor_msgs/msg/NavSatFix", 1.0),
          "/joint_states": ("sensor_msgs/msg/JointState", 50.0), "/diagnostics": ("diagnostic_msgs/msg/DiagnosticArray", 1.0),
          "/emergency_stop": ("std_msgs/msg/Bool", 2.0)}
JOINTS = [f"arm_joint_{number}" for number in range(1, 7)]
RADIUS_M, SPEED_M_S = 3.0, 0.5
STARTED = time.monotonic()

ReliabilityPolicy = Message(BEST_EFFORT="BEST_EFFORT", RELIABLE="RELIABLE")
DurabilityPolicy = Message(VOLATILE="VOLATILE", TRANSIENT_LOCAL="TRANSIENT_LOCAL")


def QoSProfile(**settings):
    return Message(**settings)


def get_message(name: str) -> str:
    if name not in {kind for kind, _rate in TOPICS.values()}:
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
        self.name, self.subscriptions, self.due = name, [], {}

    def get_topic_names_and_types(self):
        return [(topic, [kind]) for topic, (kind, _rate) in TOPICS.items()]

    def create_subscription(self, message_type, topic, callback, qos_profile):
        if qos_profile.reliability != ReliabilityPolicy.BEST_EFFORT:
            raise AssertionError("a reliable subscription receives nothing from a robot that publishes best effort")
        self.subscriptions.append((topic, callback))
        self.due[topic] = time.monotonic()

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
    waiting = sorted(((node.due[topic], number) for number, (topic, _callback) in enumerate(node.subscriptions) if topic not in ROBOT["silent"]))
    if waiting and waiting[0][0] <= now:
        topic, callback = node.subscriptions[waiting[0][1]]
        node.due[topic] = max(node.due[topic] + 1 / TOPICS[topic][1], now - 0.25)  # a queue of five keeps little of the past
        callback(sample(topic))
    else:
        time.sleep(min(timeout_sec or 0.0, max(0.0, waiting[0][0] - now) if waiting else timeout_sec or 0.0))
