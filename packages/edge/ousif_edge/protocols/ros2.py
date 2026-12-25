"""Read-only reader for robots that publish the standard ROS 2 messages.

It creates one node with subscriptions and nothing else: no publisher, no service client, no action client. So it
cannot send a command, and the robot does not notice it apart from one more listener on its topics. rclpy comes from
the ROS 2 installation of the lab computer (source its setup.bash first); nothing has to be installed with pip.

What is read, if the configuration names a topic for it:

    battery         sensor_msgs/msg/BatteryState
    odometry        nav_msgs/msg/Odometry
    fix             sensor_msgs/msg/NavSatFix
    joints          sensor_msgs/msg/JointState
    diagnostics     diagnostic_msgs/msg/DiagnosticArray
    emergency_stop  std_msgs/msg/Bool

A robot with messages of its own adds them in a subclass: `more_topics` and `vendor_state()`.
"""
from __future__ import annotations

import math
import time

from .. import ConfigError, DeviceLost
from . import ProtocolReader

TYPES = {"battery": "sensor_msgs/msg/BatteryState", "odometry": "nav_msgs/msg/Odometry", "fix": "sensor_msgs/msg/NavSatFix",
         "joints": "sensor_msgs/msg/JointState", "diagnostics": "diagnostic_msgs/msg/DiagnosticArray", "emergency_stop": "std_msgs/msg/Bool"}
CHARGING, ERROR, STALE = 1, 2, 3  # BatteryState.POWER_SUPPLY_STATUS_CHARGING, DiagnosticStatus.ERROR and .STALE


def interface(simulate: bool):
    """(rclpy, QoS for sensor data, get_message): of the ROS 2 installation, or of the stand-in."""
    if simulate:
        from ..sim import ros2
        return ros2, ros2.QoSProfile(depth=5, reliability=ros2.ReliabilityPolicy.BEST_EFFORT, durability=ros2.DurabilityPolicy.VOLATILE), ros2.get_message
    try:
        import rclpy
        from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
        from rosidl_runtime_py.utilities import get_message
    except ImportError as error:
        raise ConfigError(f"没有加载 ROS 2 环境：{error}。先执行 source /opt/ros/<版本>/setup.bash，机器人有自己的消息包时再 source 它的工作区") from None
    # Sensor data: a best-effort subscription also receives from a reliable publisher, the other way round nothing arrives.
    return rclpy, QoSProfile(depth=5, reliability=ReliabilityPolicy.BEST_EFFORT, durability=DurabilityPolicy.VOLATILE), get_message


def roll_pitch_yaw(orientation) -> list[float] | None:
    """A quaternion as [roll, pitch, yaw]. ROS uses X forward, Y left, Z up, as the common state fields do."""
    x, y, z, w = orientation.x, orientation.y, orientation.z, orientation.w
    norm = math.sqrt(x * x + y * y + z * z + w * w)
    if not math.isfinite(norm) or norm < 1e-6:
        return None  # all zeros: the publisher did not set it
    x, y, z, w = x / norm, y / norm, z / norm, w / norm
    roll = math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))
    pitch = math.asin(max(-1.0, min(1.0, 2 * (w * y - z * x))))
    yaw = math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
    return [round(roll, 4), round(pitch, 4), round(yaw, 4)]


def level(status) -> int:
    """DiagnosticStatus.level is of type byte, which rclpy hands over as bytes of length one."""
    return status.level[0] if isinstance(status.level, (bytes, bytearray)) else int(status.level)


class Ros2Reader(ProtocolReader):
    """Subclass it with profile_id and settings_key. Settings: topics, joints, max_age_s, connect_timeout_s, node_name, simulate."""

    source = "ros2-standard-messages"
    more_topics: dict[str, str] = {}  # for vendor_state(): a name of your choice and the message type; the topic is in the configuration

    def __init__(self, config: dict):
        super().__init__(config)
        self.max_age_s = float(self.setting("max_age_s", 5))
        self.drain_s = 0.2
        self.kinds = {**TYPES, **self.more_topics}
        topics = self.setting("topics")
        unknown = sorted(set(topics) - set(self.kinds)) if isinstance(topics, dict) else None
        if unknown is None or unknown:
            raise ConfigError(f"配置的 topics 写成 {{用途: 话题}}，用途只能是 {'、'.join(self.kinds)}" + (f"；不认识 {'、'.join(unknown)}" if unknown else ""))
        # null: this robot does not have it. A name without a leading slash means the same as with one.
        self.topics = {kind: "/" + str(topic).lstrip("/") for kind, topic in topics.items() if topic}
        if not self.topics:
            raise ConfigError("配置的 topics 里至少要有一个话题")
        self.joint_order = self.settings.get("joints")
        self.diagnostics: dict[str, tuple[float, int]] = {}
        self.ros = self.node = None

    def connect(self) -> None:
        simulate = bool(self.setting("simulate", False))
        self.ros, qos, get_message = interface(simulate)
        self.simulated = simulate
        self.ros.init()
        self.node = self.ros.create_node(str(self.setting("node_name", "ousif_edge_readonly")))
        timeout = float(self.setting("connect_timeout_s", 20))
        deadline = time.monotonic() + timeout
        while True:
            self.ros.spin_once(self.node, timeout_sec=0.2)
            visible = dict(self.node.get_topic_names_and_types())
            missing = [topic for topic in self.topics.values() if topic not in visible]
            if not missing:
                break
            if time.monotonic() > deadline:
                raise DeviceLost(f"{timeout:g} 秒内没有发现话题 {'、'.join(missing)}。先在这台电脑上用 ros2 topic list 确认；机器人没有的话题，在配置里写 null")
        for kind, topic in self.topics.items():
            if self.kinds[kind] not in visible[topic]:
                raise ConfigError(f"话题 {topic} 的类型是 {'、'.join(visible[topic])}，{kind} 需要 {self.kinds[kind]}")
            try:
                message_type = get_message(self.kinds[kind])
            except (ImportError, AttributeError, ValueError) as error:
                raise ConfigError(f"找不到消息类型 {self.kinds[kind]}：{error}。先 source 含有这个消息包的工作区") from None
            self.node.create_subscription(message_type, topic, lambda message, kind=kind: self.receive(kind, message), qos)

    def receive(self, kind: str, message) -> None:
        self.latest.put(kind, message)
        if kind == "diagnostics":  # every publisher reports its own parts; keep the newest report of each part
            now = time.monotonic()
            for status in message.status:
                self.diagnostics[str(status.name)] = (now, level(status))

    def read(self) -> dict:
        # Each spin_once runs one callback; a joint or odometry topic alone can bring a hundred messages per second: empty the queues.
        until = time.monotonic() + self.drain_s
        while time.monotonic() < until:
            self.ros.spin_once(self.node, timeout_sec=0.02)
        current = {kind: self.latest.get(kind, self.max_age_s) for kind in self.topics}
        if not any(message is not None for message in current.values()):
            raise DeviceLost(f"超过 {self.max_age_s:g} 秒没有收到 {'、'.join(self.topics.values())}")
        state: dict = {"warnings": []}
        unread = [self.topics[kind] for kind, message in current.items() if message is None]  # a topic that has fallen silent

        battery = current.get("battery")
        if battery is not None:
            state["battery_voltage_v"] = round(float(battery.voltage), 3)
            state["battery_current_a"] = round(float(battery.current), 3)  # negative while discharging, as in the common fields
            state["battery_temperature_c"] = round(float(battery.temperature), 2)
            if math.isnan(battery.percentage) or 0 <= battery.percentage <= 1:
                state["battery_percent"] = round(float(battery.percentage) * 100, 1)
            else:
                unread.append("percentage")  # the message defines 0 to 1; a driver that sends another range has to be fixed first
            if battery.power_supply_status:  # 0: unknown
                state["charging"] = battery.power_supply_status == CHARGING

        odometry = current.get("odometry")
        if odometry is not None:
            place, speed = odometry.pose.pose.position, odometry.twist.twist.linear
            state["position_m"] = [round(float(place.x), 3), round(float(place.y), 3), round(float(place.z), 3)]
            attitude = roll_pitch_yaw(odometry.pose.pose.orientation)
            if attitude is None:
                unread.append("orientation")
            else:
                state["rpy_rad"] = attitude
            state["body_velocity_m_s"] = [round(float(speed.x), 3), round(float(speed.y), 3), round(float(speed.z), 3)]
            state["speed_m_s"] = round(math.hypot(speed.x, speed.y), 3)

        fix = current.get("fix")
        if fix is not None:
            if fix.status.status < 0:  # STATUS_NO_FIX and, in newer releases, STATUS_UNKNOWN
                state["warnings"].append("NO_POSITION_FIX")
            else:
                state["position"] = {"latitude": round(float(fix.latitude), 7), "longitude": round(float(fix.longitude), 7)}
                state[self.prefix + "ellipsoid_altitude_m"] = round(float(fix.altitude), 2)  # above the WGS-84 ellipsoid, not above sea level

        joints = current.get("joints")
        if joints is not None:
            angles = dict(zip(joints.name, joints.position))
            order = self.joint_order or list(joints.name)
            if all(name in angles for name in order) and order:
                state["joint_positions_rad"] = [round(float(angles[name]), 4) for name in order]
            else:
                unread.append("joint_positions_rad")

        if current.get("diagnostics") is not None:
            now = time.monotonic()
            recent = {name: code for name, (seen, code) in self.diagnostics.items() if now - seen <= self.max_age_s}
            state["alert_codes"] = sorted(name for name, code in recent.items() if code == ERROR)
            if STALE in recent.values():
                state["warnings"].append("DIAGNOSTICS_STALE")
        if current.get("emergency_stop") is not None:
            state["emergency_stop"] = bool(current["emergency_stop"].data)
        if unread:
            state["unread_fields"] = unread
        state.update(self.vendor_state(lambda kind: self.latest.get(kind, self.max_age_s)))
        return state

    def close(self) -> None:
        if self.node is not None:
            self.node.destroy_node()
            self.ros.shutdown()
            self.node = None
        self.latest.clear()
        self.diagnostics.clear()
