"""A robot for test_ros2_real.py, made of a real ROS 2 node: it publishes the standard messages the way drivers do.

Battery, fix and diagnostics once per second and reliable; odometry and joints twenty times per second, the odometry as
best-effort sensor data; the emergency stop once, kept for late joiners. Start it in a ROS 2 environment:

    python3 ros2_robot.py [--stopped] [--no-temperature]
"""
import math
import sys

import rclpy
from diagnostic_msgs.msg import DiagnosticArray, DiagnosticStatus
from nav_msgs.msg import Odometry
from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy, qos_profile_sensor_data
from sensor_msgs.msg import BatteryState, JointState, NavSatFix
from std_msgs.msg import Bool

YAW = 0.4


def main() -> None:
    rclpy.init()
    node = rclpy.create_node("ousif_test_robot")
    reliable = QoSProfile(depth=10)
    kept = QoSProfile(depth=1, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.TRANSIENT_LOCAL)
    battery = node.create_publisher(BatteryState, "/battery_state", reliable)
    odometry = node.create_publisher(Odometry, "/odom", qos_profile_sensor_data)
    fix = node.create_publisher(NavSatFix, "/fix", reliable)
    joints = node.create_publisher(JointState, "/joint_states", reliable)
    diagnostics = node.create_publisher(DiagnosticArray, "/diagnostics", reliable)
    stop = node.create_publisher(Bool, "/emergency_stop", kept)
    stop.publish(Bool(data="--stopped" in sys.argv))
    count = 0

    def tick() -> None:
        nonlocal count
        count += 1
        now = node.get_clock().now().to_msg()
        place = Odometry()
        place.header.stamp, place.header.frame_id, place.child_frame_id = now, "odom", "base_link"
        place.pose.pose.position.x, place.pose.pose.position.y = 1.5, -2.25
        place.pose.pose.orientation.z, place.pose.pose.orientation.w = math.sin(YAW / 2), math.cos(YAW / 2)
        place.twist.twist.linear.x, place.twist.twist.linear.y = 0.3, 0.4
        odometry.publish(place)
        arm = JointState()
        arm.header.stamp, arm.name, arm.position = now, ["wrist", "elbow", "shoulder"], [0.1, -0.2, 0.3]
        joints.publish(arm)
        if count % 20:
            return
        power = BatteryState()
        power.header.stamp, power.voltage, power.current, power.percentage, power.present = now, 47.6, -3.25, 0.71, True
        power.temperature = math.nan if "--no-temperature" in sys.argv else 29.5
        power.charge = power.capacity = math.nan
        power.power_supply_status = BatteryState.POWER_SUPPLY_STATUS_DISCHARGING
        battery.publish(power)
        position = NavSatFix()
        position.header.stamp, position.latitude, position.longitude, position.altitude = now, 22.5431, 113.953, 41.7
        position.status.status, position.status.service = 0, 1
        fix.publish(position)
        report = DiagnosticArray()
        report.header.stamp = now
        for name, level, text in (("base/motor_left", DiagnosticStatus.OK, "ok"), ("base/motor_right", DiagnosticStatus.ERROR, "overcurrent"), ("arm/controller", DiagnosticStatus.STALE, "no data")):
            status = DiagnosticStatus()
            status.level, status.name, status.message = level, name, text
            report.status.append(status)
        diagnostics.publish(report)

    node.create_timer(0.05, tick)
    try:
        rclpy.spin(node)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
