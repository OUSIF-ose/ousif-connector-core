"""OUSIF Phase-1 CLI: validate profiles, list devices, run scenarios, show audit."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from ousif_core import (Command, Device, DeviceClass, ProfileRegistry,
                        TaskState, new_id)
from connector_hub import ConnectorHub
from function_pool import FunctionPool
from risk_rdp import RDP
from security_tisa import TISA
from worldmodel_bridge import WorldModelBridge
from scenarios import SCENARIOS


def build_hub(root: Path) -> ConnectorHub:
    registry = ProfileRegistry(root / "profiles")
    hub = ConnectorHub(registry, TISA(), RDP(), FunctionPool())
    fixtures = [
        ("uav-001", "DJI M30 巡查机", DeviceClass.UAV, "uav-dji-m30"),
        ("ugv-001", "新石器配送车", DeviceClass.UGV, "ugv-newstone"),
        ("robot-001", "具身服务机器人", DeviceClass.ROBOT, "robot-embodied"),
        ("dog-001", "Unitree 机器狗", DeviceClass.ROBOT_DOG, "robotdog-unitree"),
        ("usv-001", "云洲无人艇", DeviceClass.USV, "usv-yunzhou"),
    ]
    for did, name, cls, pid in fixtures:
        hub.register(Device(did, name, cls, pid, tags=["demo"]))
    return hub


def main() -> int:
    p = argparse.ArgumentParser(prog="ousif", description="OUSIF Phase-1 demo CLI")
    p.add_argument("--root", default=str(Path(__file__).parent),
                   help="phase1 root directory")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("profiles", help="list equipment profiles")
    sub.add_parser("devices", help="list registered demo devices")
    sub.add_parser("audit", help="show evidence log")
    sp = sub.add_parser("run", help="run one or all scenarios")
    sp.add_argument("scenario", nargs="?", default="all",
                    choices=["all", "s1", "s2", "s3", "s4"])
    sv = sub.add_parser("send", help="send a universal command")
    sv.add_argument("target")
    sv.add_argument("verb")
    sv.add_argument("--issuer", default="operator")

    args = p.parse_args()
    root = Path(args.root)
    hub = build_hub(root)

    if args.cmd == "profiles":
        print(json.dumps([p.to_dict() if hasattr(p, "to_dict") else {
            "profile_id": p.profile_id, "protocol": p.protocol,
            "capabilities": p.capabilities} for p in hub.profiles.all()],
            ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "devices":
        print(json.dumps(hub.list_devices(), ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "audit":
        print(json.dumps(hub.audit_log(), ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "send":
        res = hub.emit(Command(new_id("cmd"), args.verb, args.target,
                               issuer=args.issuer))
        print(json.dumps(res.to_dict(), ensure_ascii=False, indent=2))
        return 0 if res.accepted else 1
    if args.cmd == "run":
        world = WorldModelBridge()
        chosen = SCENARIOS if args.scenario == "all" else [
            SCENARIOS[int(args.scenario[1]) - 1]]
        results = []
        for cls in chosen:
            sc = cls(hub, world)
            results.append(sc.run().to_dict())
        print(json.dumps(results, ensure_ascii=False, indent=2))
        return 0 if all(r["success"] for r in results) else 1
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
