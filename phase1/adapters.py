"""Protocol adapters (D2). Each adapter translates OUSIF verbs to a dialect.

All adapters are simulator-backed so the demo runs without hardware.
"""
from __future__ import annotations

import time
from typing import Any, Dict, Optional

from ousif_core import Command, CommandResult, Device, Profile, TaskState, translate


class AdapterError(Exception):
    pass


class BaseAdapter:
    protocol = "simulator"

    def __init__(self, device: Device, profile: Profile):
        self.device = device
        self.profile = profile
        self.last_action = ""

    def handles(self, verb: str) -> bool:
        return self.profile.supports(verb)

    def execute(self, cmd: Command) -> CommandResult:
        if not self.handles(cmd.verb):
            return CommandResult(cmd.command_id, TaskState.FAILED, False,
                                 f"verb {cmd.verb} not supported by profile")
        action = translate(cmd.verb, self.protocol)
        self.last_action = action
        return self._execute_action(cmd, action)

    def _execute_action(self, cmd: Command, action: str) -> CommandResult:
        raise NotImplementedError

    def status(self) -> Dict[str, Any]:
        return {
            "device_id": self.device.device_id,
            "protocol": self.protocol,
            "health": self.device.health,
            "last_action": self.last_action,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }


class MavlinkAdapter(BaseAdapter):
    protocol = "MAVLINK"

    def _execute_action(self, cmd, action):
        payload = {"mavlink_action": action, "target_system": 1}
        return CommandResult(cmd.command_id, TaskState.ACCEPTED, True,
                             f"MAVLink {action} dispatched", payload=payload)


class VDA5050Adapter(BaseAdapter):
    protocol = "VDA5050"

    def _execute_action(self, cmd, action):
        payload = {"order_action": action, "vehicle_id": self.device.device_id}
        return CommandResult(cmd.command_id, TaskState.ACCEPTED, True,
                             f"VDA-5050 {action} dispatched", payload=payload)


class ROS2Adapter(BaseAdapter):
    """Used by both embodied robots and robot dogs (DDS/ROS 2)."""
    protocol = "ROS2"

    def _execute_action(self, cmd, action):
        payload = {"topic": action, "qos": "reliable", "node": "ousif_bridge"}
        return CommandResult(cmd.command_id, TaskState.ACCEPTED, True,
                             f"ROS 2 {action} published", payload=payload)


class ModbusAdapter(BaseAdapter):
    protocol = "MODBUS"

    def _execute_action(self, cmd, action):
        payload = {"function": action, "unit": 1}
        return CommandResult(cmd.command_id, TaskState.ACCEPTED, True,
                             f"Modbus {action} applied", payload=payload)


class SimulatorAdapter(BaseAdapter):
    protocol = "simulator"

    def _execute_action(self, cmd, action):
        time.sleep(0.001)
        return CommandResult(cmd.command_id, TaskState.COMPLETED, True,
                             f"simulated {action}", payload={"simulated": True})


ADAPTERS = {
    "MAVLINK": MavlinkAdapter,
    "VDA5050": VDA5050Adapter,
    "ROS2": ROS2Adapter,
    "MODBUS": ModbusAdapter,
    "simulator": SimulatorAdapter,
}


def build_adapter(device: Device, profile: Profile) -> BaseAdapter:
    cls = ADAPTERS.get(profile.protocol)
    if cls is None:
        raise AdapterError(f"no adapter for protocol {profile.protocol}")
    return cls(device, profile)
