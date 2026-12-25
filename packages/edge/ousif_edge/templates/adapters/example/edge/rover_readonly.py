#!/usr/bin/env python3
"""Read-only edge agent for the Example Rover, a device that does not exist.

It has two uses: rehearse everything without a robot, and serve as the template for a new device, which
`ousif-edge new <vendor> <model>` copies. Every place that a new device has to change is marked TODO.

    python3 rover_readonly.py --config config/rover.example.json --once
"""
from __future__ import annotations

import importlib
import math
import sys
from pathlib import Path

# The package ousif-edge. To install it: https://github.com/OUSIF-ose/ousif-connector-core/tree/main/packages/edge
from ousif_edge import ConfigError, DeviceLost, ReadOnly, Reader, main


class RoverReader(Reader):
    profile_id = "example-rover"  # same as in the Profile, starting with the vendor
    # TODO 数据来自厂商的哪个接口 / the vendor interface that the values come from
    source = "example-rover-sdk"
    # TODO 断线后由代理重新连接；SDK 会自己重连就写 False / the agent reconnects; False if the SDK does it itself
    reconnect = True
    # TODO 只列读取用的函数，没列出的一律调用不到 / reading functions only; nothing else can be called
    FUNCTIONS = {"is_connected", "battery", "speed", "pose", "mode", "alerts", "tray_is_open", "disconnect"}

    robot = None

    def connect(self) -> None:
        settings = self.config["rover"]
        sys.path.insert(0, str(Path(self.config["folder"], settings["sdk_path"])))
        try:
            sdk = importlib.import_module("example_sdk")  # TODO 厂商 SDK 的模块名 / the module of the vendor SDK
        except ImportError as error:
            raise ConfigError(f"加载不了厂商 SDK：{error}。核对配置里的 sdk_path") from None
        # TODO 厂商的连接方法 / how the vendor SDK connects
        connection = sdk.connect(settings["robot_ip"], timeout_s=settings["connect_timeout_s"])
        if connection is None:
            raise DeviceLost(f"{settings['robot_ip']} 没有回应。先核对设备是否开机、网线和地址")
        self.robot = ReadOnly(connection, self.FUNCTIONS)
        self.simulated = getattr(sdk, "SIMULATED", False)  # the stand-in in fake_sdk says so; a vendor SDK does not

    def read(self) -> dict:
        if not self.robot.is_connected():
            raise DeviceLost("连接已经断开")
        battery = self.robot.battery()
        x, y, heading = self.robot.pose()
        # TODO 左边是通用状态字段，右边是厂商的数据，单位在这里换算 / common names left, vendor values and units right
        state = {
            "battery_percent": round(battery * 100, 1),  # 0–1 in the SDK
            "speed_m_s": round(self.robot.speed() / 3.6, 3),  # km/h in the SDK
            "position_m": [round(x, 3), round(y, 3), 0.0],
            "rpy_rad": [0.0, 0.0, round(math.radians(heading), 4)],  # degrees in the SDK
            "system_mode": self.robot.mode(),
            "alert_codes": self.robot.alerts(),
            "example_tray_open": self.robot.tray_is_open(),  # not a common field, so it starts with the vendor
            "warnings": [],
        }
        if battery <= 0.2:
            state["warnings"].append("LOW_BATTERY")
        return state

    def close(self) -> None:
        if self.robot is not None:
            self.robot.disconnect()
            self.robot = None


if __name__ == "__main__":
    sys.exit(main(RoverReader, "Example Rover 只读边缘代理：只上报状态，不发送任何动作"))
