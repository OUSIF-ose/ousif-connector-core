"""Minimal conformance checks (D12). Run: python conformance.py"""
from __future__ import annotations

import sys
from pathlib import Path

from ousif_core import (Device, DeviceClass, ProfileRegistry, UNIVERSAL_VERBS,
                        validate_verb, translate)
from connector_hub import ConnectorHub
from function_pool import FunctionPool
from risk_rdp import RDP
from security_tisa import TISA
from worldmodel_bridge import WorldModelBridge
from scenarios import SCENARIOS


def check(name: str, cond: bool, failures: list) -> None:
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        failures.append(name)


def main() -> int:
    failures: list = []
    root = Path(__file__).parent
    registry = ProfileRegistry(root / "profiles")

    check("profiles >= 5", len(registry.all()) >= 5, failures)
    check("command set >= 25 verbs", len(UNIVERSAL_VERBS) >= 25, failures)
    check("verb validation", validate_verb("MOVE.TO") and not validate_verb("BAD"),
          failures)
    check("dialect translation", translate("TAKEOFF", "MAVLINK") == "MAV_CMD_NAV_TAKEOFF",
          failures)

    hub = ConnectorHub(registry, TISA(), RDP(), FunctionPool())
    hub.register(Device("uav-001", "UAV", DeviceClass.UAV, "uav-dji-m30"))
    hub.register(Device("ugv-001", "UGV", DeviceClass.UGV, "ugv-newstone"))
    hub.register(Device("robot-001", "Robot", DeviceClass.ROBOT, "robot-embodied"))
    hub.register(Device("dog-001", "Dog", DeviceClass.ROBOT_DOG, "robotdog-unitree"))
    hub.register(Device("usv-001", "USV", DeviceClass.USV, "usv-yunzhou"))
    check("devices registered", len(hub.list_devices()) == 5, failures)

    world = WorldModelBridge()
    for cls in SCENARIOS:
        r = cls(hub, world).run()
        check(f"scenario {cls.scenario_id}", r.success, failures)

    check("evidence log non-empty", len(hub.audit_log()) > 0, failures)
    check("function pool match", len(hub.pool.match("Decide")) >= 1, failures)

    print(f"\n{len(failures)} failure(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
