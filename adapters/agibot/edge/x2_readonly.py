#!/usr/bin/env python3
"""Read-only edge agent for the AgiBot Lingxi X2 (AimDK_X2, ROS 2 Humble).

It subscribes to three state topics and publishes nothing, so it does not change who controls the robot. Source the
ROS 2 and AimDK workspaces first:

    python3 x2_readonly.py --config /etc/ousif/x2-ultra.json --once
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages/edge"))
from ousif_edge import ConfigError, DeviceLost, Reader, main  # noqa: E402

BATTERY, SYSTEM, ALERTS = "/aima/hal/pmu/state", "/aima/sm/system_state", "/aima/hds/alert_code_list"
SYSTEM_STATUS = {0: "IN_INITIAL", 1: "IN_READY", 2: "IN_MOVE", 3: "IN_ROLLBACK", 4: "IN_FALLBACK", 5: "IN_FALLBACK_MOVE"}
MISSING = object()


def field_names(message) -> list[str]:
    describe = getattr(message, "get_fields_and_field_types", None)
    return list(describe()) if describe else [name for name in vars(message) if not name.startswith("_")]


def is_message(value) -> bool:
    return hasattr(value, "get_fields_and_field_types") or hasattr(value, "__dict__")


def find(message, name, depth=2):
    """A field by name, also inside nested messages: the manual lists the fields but not how they are grouped."""
    value = getattr(message, name, MISSING)
    if value is not MISSING or depth == 0:
        return value
    for inner in field_names(message):
        child = getattr(message, inner, None)
        if is_message(child):
            value = find(child, name, depth - 1)
            if value is not MISSING:
                return value
    return MISSING


def alert_codes(message) -> list[str]:
    for name in field_names(message):
        items = getattr(message, name, None)
        if isinstance(items, (list, tuple)):
            return [str(item.code) for item in items if hasattr(item, "code")]
    return []


class X2Reader(Reader):
    profile_id = "agibot-x2-remote-guide"
    adapter_id = "agibot-aimrt"
    source = "agibot-x2-aimdk"

    def __init__(self, config: dict):
        super().__init__(config)
        self.settings = config.get("x2", {})
        # The battery topic comes once per second. A robot that falls silent is lost after this time; the connector shows it offline
        # 15 seconds later, and test stage 1 allows 20 seconds in all.
        self.max_age_s = float(self.settings.get("max_age_s", 3))
        self.drain_s = 0.2
        self.latest: dict[str, tuple[float, object]] = {}
        self.rclpy = self.node = None

    def connect(self) -> None:
        try:
            import rclpy
            from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
            from rosidl_runtime_py.utilities import get_message
        except ImportError as error:
            raise ConfigError(f"没有加载 ROS 2 环境：{error}。先 source /opt/ros/humble/setup.bash 和 AimDK 工作区的 setup.bash") from None
        self.rclpy = rclpy
        rclpy.init()
        self.node = rclpy.create_node("ousif_edge_readonly")
        deadline = time.monotonic() + float(self.settings.get("connect_timeout_s", 20))
        types: dict[str, list[str]] = {}
        while BATTERY not in types or SYSTEM not in types:
            if time.monotonic() > deadline:
                missing = "、".join(topic for topic in (BATTERY, SYSTEM) if topic not in types)
                raise DeviceLost(f"没有发现话题 {missing}。先在同一台电脑上用 ros2 topic list 确认能看到机器人的话题")
            rclpy.spin_once(self.node, timeout_sec=0.2)
            types = dict(self.node.get_topic_names_and_types())
        # The robot publishes these topics as BEST_EFFORT; a RELIABLE subscriber would receive nothing.
        qos = QoSProfile(depth=5, reliability=ReliabilityPolicy.BEST_EFFORT, durability=DurabilityPolicy.VOLATILE)
        for topic in (BATTERY, SYSTEM, ALERTS):
            if topic not in types:
                continue
            try:
                message_type = get_message(types[topic][0])
            except (ImportError, AttributeError, ValueError) as error:
                raise ConfigError(f"找不到消息类型 {types[topic][0]}：{error}。AimDK 版本要和机器人固件版本一致") from None
            self.node.create_subscription(message_type, topic, lambda message, topic=topic: self.receive(topic, message), qos)

    def receive(self, topic: str, message) -> None:
        self.latest[topic] = (time.monotonic(), message)

    def current(self, topic: str):
        received = self.latest.get(topic)
        return received[1] if received and time.monotonic() - received[0] <= self.max_age_s else None

    def read(self) -> dict:
        first = time.monotonic() + self.max_age_s
        while not self.latest and time.monotonic() < first:
            self.rclpy.spin_once(self.node, timeout_sec=0.1)
        # Each spin_once runs one callback, and the alert topic alone brings 20 messages per second: empty the queues.
        drained = time.monotonic() + self.drain_s
        while time.monotonic() < drained:
            self.rclpy.spin_once(self.node, timeout_sec=0.02)
        battery, system, alerts = self.current(BATTERY), self.current(SYSTEM), self.current(ALERTS)
        if battery is None and system is None:
            raise DeviceLost(f"超过 {self.max_age_s:g} 秒没有收到 {BATTERY} 和 {SYSTEM}")
        state: dict = {"warnings": []}
        unread = []
        for name, field, message in (("battery_percent", "battery_remaining_capacity_percentage", battery),
                                     ("battery_temperature_c", "battery_temperature", battery),
                                     ("battery_voltage_v", "battery_pack_voltage", battery),
                                     ("system_mode", "cur_state", system)):
            value = MISSING if message is None else find(message, field)
            if value is MISSING:
                unread.append(field)
            else:
                state[name] = value if isinstance(value, str) else round(float(value), 2)
        status = MISSING if system is None else find(system, "cur_status")
        if status is MISSING:
            unread.append("cur_status")
        else:
            number = int(getattr(status, "value", status))
            state["system_status"] = SYSTEM_STATUS.get(number, str(number))
        if alerts is not None:
            state["alert_codes"] = alert_codes(alerts)
        if unread:
            state["unread_fields"] = unread  # the message layout differs from the manual: report it, do not guess
        if state.get("battery_percent", 100) <= 50:
            state["warnings"].append("BATTERY_BELOW_START_LEVEL")
        if state.get("system_mode") == "EStop":
            state["warnings"].append("ESTOP")
        return state

    def close(self) -> None:
        if self.node is not None:
            self.node.destroy_node()
            self.rclpy.shutdown()
            self.node = None


if __name__ == "__main__":
    sys.exit(main(X2Reader, "灵犀 X2 只读边缘代理：只订阅状态话题，不发布、不调用服务"))
