"""Function pool (D4): capability registration, water-level state and matching."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

from ousif_core import Device, Profile


@dataclass
class Function:
    function_id: str
    name: str
    category: str  # Perceive / Decide / Act / Comm
    provider: str
    handler: Callable[..., Any]
    cost: float = 1.0
    risk_level: str = "L0"
    tags: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {"function_id": self.function_id, "name": self.name,
                "category": self.category, "provider": self.provider,
                "cost": self.cost, "risk_level": self.risk_level,
                "tags": self.tags}


class FunctionPool:
    def __init__(self):
        self._functions: Dict[str, Function] = {}
        self._water: Dict[str, str] = {}  # function_id -> ONLINE/DEGRADED/OFFLINE
        self._install_builtins()

    def _install_builtins(self) -> None:
        builtins = [
            Function("fn.sense.scan", "环境扫描", "Perceive", "ousif-core",
                     lambda **kw: {"scan": "ok", **kw}, tags=["LIDAR", "UAV", "UGV"]),
            Function("fn.move.navigate", "自主导航", "Act", "ousif-core",
                     lambda **kw: {"navigate": "ok", **kw}, tags=["UGV", "ROBOT"]),
            Function("fn.carry.deliver", "载荷投送", "Act", "ousif-core",
                     lambda **kw: {"deliver": "ok", **kw}, tags=["UAV", "UGV"]),
            Function("fn.world.predict", "世界模型推演", "Decide", "ousif-sim-bridge",
                     lambda **kw: {"prediction": "nominal", **kw},
                     tags=["WORLD_MODEL", "PHYSICAL_AI"]),
            Function("fn.comm.relay", "通信中继", "Comm", "ousif-core",
                     lambda **kw: {"relay": "ok", **kw}, tags=["UAV", "INFRA"]),
        ]
        for f in builtins:
            self.register_function(f)

    def register_function(self, f: Function) -> None:
        self._functions[f.function_id] = f
        self._water[f.function_id] = "ONLINE"

    def register_device(self, device: Device, profile: Profile) -> None:
        for cap in profile.capabilities:
            fid = f"dev.{device.device_id}.{cap.lower().replace('.', '_')}"
            self._functions[fid] = Function(
                fid, cap, "Act", device.device_id,
                lambda c=cap, **kw: {"device": device.device_id, "verb": c, **kw},
                tags=[device.device_class.value])
            self._water[fid] = "ONLINE"

    def set_water_level(self, function_id: str, state: str) -> None:
        if function_id in self._water:
            self._water[function_id] = state

    def match(self, category: str, tag: str = "") -> List[Dict[str, Any]]:
        out = []
        for fid, f in self._functions.items():
            if f.category != category or self._water[fid] != "ONLINE":
                continue
            if tag and tag not in f.tags:
                continue
            out.append(f.to_dict())
        return out

    def invoke(self, function_id: str, **kwargs) -> Dict[str, Any]:
        f = self._functions.get(function_id)
        if not f:
            return {"ok": False, "error": "function not found"}
        if self._water[function_id] != "ONLINE":
            return {"ok": False, "error": f"function {self._water[function_id]}"}
        return {"ok": True, "result": f.handler(**kwargs)}
