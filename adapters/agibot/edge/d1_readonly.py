#!/usr/bin/env python3
"""Read-only edge agent for the AgiBot D1 Ultra (SDK agibot_D1_Edu-Ultra, HighLevel).

Connecting the SDK takes control away from the remote controller, even if only state is read, and the robot goes into
damping and lies down about 3 seconds after the SDK goes silent. So the robot must already lie on the floor:

    python3 d1_readonly.py --config /etc/ousif/d1-ultra.json --robot-is-lying-down --once
"""
from __future__ import annotations

import importlib
import platform
import sys
import time
from pathlib import Path

from ousif_edge import ConfigError, DeviceLost, main

# HighLevel::getCurrentCtrlmode(), chapter 4.1.22 of the SDK manual
CONTROL_MODES = {0: "趴下（阻尼）", 1: "站立", 10: "趴下（电机自由）", 18: "移动", 21: "动作", 51: "趴下"}
LYING = {0, 10, 51}
# The SDK drops the connection on a low battery; the tail light turns yellow below 20 %.
LOW_BATTERY_PERCENT = 20


class ReadOnlyHighLevel:
    """The only door to the SDK object: calling anything but these functions raises AttributeError."""

    ALLOWED = frozenset({"initRobot", "checkConnect", "getBatteryPower", "getCurrentCtrlmode", "getRPY",
                         "getBodyVelocity", "getPosition"})

    def __init__(self, sdk_object):
        self._sdk_object = sdk_object

    def __getattr__(self, name):
        if name not in ReadOnlyHighLevel.ALLOWED:
            raise AttributeError(f"{name} is not a read-only function")
        return getattr(self._sdk_object, name)


class D1Reader:
    source = "agibot-d1-highlevel"

    def __init__(self, config: dict):
        self.settings = config["d1"]
        self.robot = None
        self.warned = set()

    def connect(self) -> None:
        architecture = {"amd64": "x86_64", "arm64": "aarch64"}.get(platform.machine().lower(), platform.machine().lower())
        library = Path(self.settings["sdk_lib"]) / architecture
        sys.path.insert(0, str(library))
        try:
            sdk = importlib.import_module("mc_sdk_zsl_1_py")
        except ImportError as error:
            raise ConfigError(f"加载不了 D1 SDK（{library}）：{error}。SDK 只提供 Python 3.10 的库，"
                              f"当前是 {platform.python_version()}") from None
        self.robot = ReadOnlyHighLevel(sdk.HighLevel())
        self.robot.initRobot(self.settings["local_ip"], int(self.settings.get("local_port", 43988)), self.settings["robot_ip"])
        deadline = time.monotonic() + float(self.settings.get("connect_timeout_s", 10))
        while not (self.robot.checkConnect() and int(self.robot.getBatteryPower()) > 0):
            if time.monotonic() > deadline:
                raise DeviceLost("SDK 没有连上机器狗。先核对机器狗上 sdk_config.yaml 的 target_ip 是不是本机地址 "
                                 f"{self.settings['local_ip']}，改过后要重启机器狗")
            time.sleep(0.2)

    def read(self) -> dict:
        if not self.robot.checkConnect():
            raise DeviceLost("SDK 连接已断开。电量过低时 SDK 会自动断开，先看尾灯：黄灯就先充电")
        battery, mode = int(self.robot.getBatteryPower()), int(self.robot.getCurrentCtrlmode())
        if battery == 0:  # a robot at 0 % is switched off, so 0 means that no state has arrived yet
            raise DeviceLost("SDK 已连接，但还没有收到状态数据")
        state = {
            "battery_percent": battery,
            "control_mode": mode, "control_mode_text": CONTROL_MODES.get(mode, "未知"),
            "rpy_rad": [round(float(value), 4) for value in self.robot.getRPY()],
            "body_velocity_m_s": [round(float(value), 4) for value in self.robot.getBodyVelocity()],
            "position_m": [round(float(value), 4) for value in self.robot.getPosition()],
            "warnings": [],
        }
        if battery <= LOW_BATTERY_PERCENT:
            state["warnings"].append("LOW_BATTERY")
        if mode not in LYING:
            state["warnings"].append("NOT_LYING_DOWN")
        return state

    def close(self) -> None:
        self.robot = None  # the SDK has no disconnect function; the robot damps about 3 seconds after the last data


def arguments(parser) -> None:
    parser.add_argument("--robot-is-lying-down", action="store_true",
                        help="确认机器狗已经趴在地上、周围 1 米没有人。连接 SDK 会夺走遥控器的控制权")


def confirm(parsed) -> None:
    if not parsed.robot_is_lying_down:
        raise ConfigError("连接 SDK 会夺走遥控器的控制权，程序退出约 3 秒后机器狗会进入阻尼并趴下。"
                          "请先让机器狗趴在地上、清空周围 1 米，再加上参数 --robot-is-lying-down")


if __name__ == "__main__":
    sys.exit(main("agibot-d1-ultra", D1Reader, "D1 Ultra 只读边缘代理：只上报状态，不发送任何动作", arguments, confirm))
