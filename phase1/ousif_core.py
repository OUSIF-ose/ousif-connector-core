"""OUSIF Phase-1 core models, command catalog and profile registry.

Single-source semantics follow the OUSIF principle: the .proto contract in
proto/ousif_v1.proto is normative; this module is the runnable Python binding.
"""
from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field, asdict
from enum import Enum
from pathlib import Path
from typing import Any, Dict, List, Optional


class DeviceClass(str, Enum):
    UAV = "UAV"
    UGV = "UGV"
    ROBOT = "ROBOT"
    ROBOT_DOG = "ROBOT_DOG"
    USV = "USV"
    INFRA = "INFRA"


class TaskState(str, Enum):
    CREATED = "CREATED"
    ACCEPTED = "ACCEPTED"
    RUNNING = "RUNNING"
    PAUSED = "PAUSED"
    CANCELLED = "CANCELLED"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


class RiskLevel(str, Enum):
    L0 = "L0"
    L1 = "L1"
    L2 = "L2"
    L3 = "L3"


class DataLevel(str, Enum):
    D0 = "D0"
    D1 = "D1"
    D2 = "D2"
    D3 = "D3"


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def new_id(prefix: str = "id") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


@dataclass
class Device:
    device_id: str
    name: str
    device_class: DeviceClass
    profile_id: str
    endpoint: str = ""
    authority_level: str = "L2"
    data_level: DataLevel = DataLevel.D1
    tags: List[str] = field(default_factory=list)
    health: str = "UNKNOWN"
    risk: RiskLevel = RiskLevel.L0

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["device_class"] = self.device_class.value
        d["data_level"] = self.data_level.value
        d["risk"] = self.risk.value
        return d


@dataclass
class Command:
    command_id: str
    verb: str
    target_id: str
    payload: Dict[str, Any] = field(default_factory=dict)
    issuer: str = "anonymous"
    issued_at: str = field(default_factory=now_iso)
    deadline_ms: int = 5000
    correlation_id: str = field(default_factory=lambda: new_id("corr"))

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class CommandResult:
    command_id: str
    state: TaskState
    accepted: bool
    message: str = ""
    evidence_id: str = ""
    finished_at: str = field(default_factory=now_iso)
    payload: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["state"] = self.state.value
        return d


@dataclass
class Event:
    event_id: str
    event_type: str
    source: str
    payload: Dict[str, Any]
    timestamp: str = field(default_factory=now_iso)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class Profile:
    profile_id: str
    device_class: DeviceClass
    vendor: str
    model: str
    capabilities: List[str]
    performance: Dict[str, Any]
    limits: Dict[str, Any]
    protocol: str
    schema_version: str = "1.0"

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Profile":
        return cls(
            profile_id=d["profile_id"],
            device_class=DeviceClass(d["device_class"]),
            vendor=d.get("vendor", ""),
            model=d.get("model", ""),
            capabilities=list(d.get("capabilities", [])),
            performance=dict(d.get("performance", {})),
            limits=dict(d.get("limits", {})),
            protocol=d.get("protocol", "simulator"),
            schema_version=d.get("schema_version", "1.0"),
        )

    def supports(self, verb: str) -> bool:
        return verb in self.capabilities


class ProfileRegistry:
    """Loads equipment performance profiles (JSON) from a directory."""

    def __init__(self, profiles_dir: Optional[Path] = None):
        self.profiles_dir = profiles_dir or Path(__file__).parent / "profiles"
        self._items: Dict[str, Profile] = {}
        self.load()

    def load(self) -> None:
        self._items.clear()
        if not self.profiles_dir.exists():
            return
        for p in sorted(self.profiles_dir.glob("*.json")):
            data = json.loads(p.read_text(encoding="utf-8"))
            prof = Profile.from_dict(data)
            self._items[prof.profile_id] = prof

    def get(self, profile_id: str) -> Optional[Profile]:
        return self._items.get(profile_id)

    def all(self) -> List[Profile]:
        return list(self._items.values())


# ---------------------------------------------------------------------------
# Universal command set v1 (D3): verb + dialect mapping.
# Covers UAV / UGV / embodied robot / robot dog / USV / infrastructure.
# ---------------------------------------------------------------------------
UNIVERSAL_VERBS = {
    "SESSION.HELLO", "SESSION.BYE", "STATUS.GET", "HEARTBEAT",
    "MOVE.TO", "MOVE.STOP", "MOVE.PAUSE", "MOVE.RESUME",
    "TAKEOFF", "LAND", "RTL", "GOTO.WAYPOINT", "PATROL.START", "PATROL.STOP",
    "DELIVERY.PICKUP", "DELIVERY.DROPOFF", "CAPTURE.IMAGE", "CAPTURE.VIDEO",
    "SENSE.SCAN", "INVOKE.FUNCTION", "EMERGENCY.STOP", "CONFIG.SET",
    "OTA.PREPARE", "REPORT.EVENT", "WORLD.UPDATE",
}

# OUSIF verb -> vendor dialect mapping (semantic interoperability).
DIALECTS = {
    "MAVLINK": {
        "TAKEOFF": "MAV_CMD_NAV_TAKEOFF",
        "LAND": "MAV_CMD_NAV_LAND",
        "RTL": "MAV_CMD_NAV_RETURN_TO_LAUNCH",
        "GOTO.WAYPOINT": "MAV_CMD_NAV_WAYPOINT",
        "MOVE.STOP": "MAV_CMD_DO_PAUSE_CONTINUE",
        "EMERGENCY.STOP": "MAV_CMD_DO_FLIGHTTERMINATION",
    },
    "VDA5050": {
        "MOVE.TO": "order/1",
        "MOVE.STOP": "stop",
        "DELIVERY.PICKUP": "load",
        "DELIVERY.DROPOFF": "unload",
        "STATUS.GET": "state",
    },
    "ROS2": {
        "MOVE.TO": "/nav_to_pose",
        "MOVE.STOP": "/cmd_vel_zero",
        "SENSE.SCAN": "/scan_request",
        "INVOKE.FUNCTION": "/function_pool/invoke",
        "EMERGENCY.STOP": "/estop",
    },
    "MODBUS": {
        "CONFIG.SET": "write_register",
        "STATUS.GET": "read_registers",
    },
}


def translate(verb: str, protocol: str) -> str:
    """Translate a universal verb into a vendor dialect action."""
    if verb not in UNIVERSAL_VERBS:
        raise ValueError(f"unknown universal verb: {verb}")
    return DIALECTS.get(protocol, {}).get(verb, verb)


def validate_verb(verb: str) -> bool:
    return verb in UNIVERSAL_VERBS
