"""Connector hub core (D1): registry, authority, lifecycle, routing, evidence, northbound API."""
from __future__ import annotations

import json
from typing import Any, Dict, List, Optional

from ousif_core import (Command, CommandResult, Device, Event, Profile, TaskState,
                        new_id, now_iso, validate_verb)
from adapters import build_adapter
from security_tisa import TISA
from risk_rdp import RDP
from function_pool import FunctionPool


class ConnectorHub:
    """In-memory reference implementation of OUSIF Connector Hub."""

    def __init__(self, profiles, tisa: Optional[TISA] = None,
                 rdp: Optional[RDP] = None, pool: Optional[FunctionPool] = None):
        from ousif_core import ProfileRegistry
        self.profiles: ProfileRegistry = profiles
        self.devices: Dict[str, Device] = {}
        self.adapters: Dict[str, Any] = {}
        self.tisa = tisa or TISA()
        self.rdp = rdp or RDP()
        self.pool = pool or FunctionPool()
        self.tasks: Dict[str, TaskState] = {}
        self.evidence: List[Event] = []

    def register(self, device: Device) -> Dict[str, Any]:
        profile = self.profiles.get(device.profile_id)
        if profile is None:
            return {"ok": False, "error": f"profile {device.profile_id} not found"}
        credential = self.tisa.issue_credential(device)
        device.health = "ONLINE"
        self.devices[device.device_id] = device
        self.adapters[device.device_id] = build_adapter(device, profile)
        self.pool.register_device(device, profile)
        self._audit("DEVICE.REGISTERED", device.device_id,
                    {"credential": credential.serial, "profile": profile.profile_id})
        return {"ok": True, "device": device.to_dict()}

    def emit(self, cmd: Command) -> CommandResult:
        if not validate_verb(cmd.verb):
            return CommandResult(cmd.command_id, TaskState.FAILED, False,
                                 f"unknown verb {cmd.verb}")

        device = self.devices.get(cmd.target_id)
        if device is None:
            return CommandResult(cmd.command_id, TaskState.FAILED, False,
                                 f"device {cmd.target_id} not registered")

        # Authority & stop (D1): only authorized issuers may task a device.
        if not self.tisa.authorize(cmd.issuer, device, cmd.verb):
            self._audit("AUTH.DENIED", cmd.target_id,
                        {"issuer": cmd.issuer, "verb": cmd.verb})
            return CommandResult(cmd.command_id, TaskState.FAILED, False,
                                 "issuer not authorized")

        # Risk reduction gate (D6): may downgrade or stop an unsafe action.
        decision = self.rdp.evaluate(device, cmd)
        if decision.blocked:
            self._audit("RISK.BLOCKED", cmd.target_id,
                        {"reason": decision.reason, "verb": cmd.verb})
            return CommandResult(cmd.command_id, TaskState.CANCELLED, False,
                                 f"blocked by RDP: {decision.reason}")

        adapter = self.adapters[cmd.target_id]
        result = adapter.execute(cmd)
        self.tasks[cmd.command_id] = result.state
        self._audit("COMMAND.EXECUTED", cmd.target_id,
                    {"verb": cmd.verb, "state": result.state.value,
                     "issuer": cmd.issuer})
        result.evidence_id = self.evidence[-1].event_id if self.evidence else ""
        return result

    def stop(self, target_id: str, issuer: str) -> CommandResult:
        cmd = Command(new_id("cmd"), "EMERGENCY.STOP", target_id,
                      issuer=issuer)
        return self.emit(cmd)

    def status(self, target_id: str) -> Dict[str, Any]:
        adapter = self.adapters.get(target_id)
        if not adapter:
            return {"error": "not registered"}
        return adapter.status()

    def list_devices(self) -> List[Dict[str, Any]]:
        return [d.to_dict() for d in self.devices.values()]

    def invoke_function(self, function_id: str, **kwargs) -> Dict[str, Any]:
        return self.pool.invoke(function_id, **kwargs)

    def _audit(self, event_type: str, source: str, payload: Dict[str, Any]) -> None:
        ev = Event(new_id("evt"), event_type, source, payload)
        self.evidence.append(ev)

    def audit_log(self) -> List[Dict[str, Any]]:
        return [e.to_dict() for e in self.evidence]
