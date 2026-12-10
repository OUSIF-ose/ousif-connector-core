"""TISA trusted stack (D7): identity, credential, authorization, data level, evidence."""
from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from typing import Dict, List, Optional

from ousif_core import Device, DataLevel, new_id, now_iso


@dataclass
class Credential:
    serial: str
    device_id: str
    fingerprint: str
    issued_at: str
    valid: bool = True


class TISA:
    """Demo trusted component: one device one credential, least privilege."""

    def __init__(self, secret: str = "ousif-demo-secret"):
        self.secret = secret.encode("utf-8")
        self._creds: Dict[str, Credential] = {}
        self._issuers: Dict[str, List[str]] = {
            "operator": ["*"],
            "scenario": ["STATUS.GET", "HEARTBEAT", "MOVE.TO", "MOVE.STOP",
                         "TAKEOFF", "LAND", "RTL", "GOTO.WAYPOINT",
                         "PATROL.START", "PATROL.STOP", "INVOKE.FUNCTION",
                         "DELIVERY.PICKUP", "DELIVERY.DROPOFF", "SENSE.SCAN",
                         "CAPTURE.IMAGE", "CAPTURE.VIDEO", "WORLD.UPDATE",
                         "EMERGENCY.STOP", "CONFIG.SET"],
        }

    def issue_credential(self, device: Device) -> Credential:
        fp = hashlib.sha256(f"{device.device_id}|{device.profile_id}".encode()).hexdigest()[:24]
        cred = Credential(new_id("cert"), device.device_id, fp, now_iso())
        self._creds[device.device_id] = cred
        return cred

    def credential(self, device_id: str) -> Optional[Credential]:
        return self._creds.get(device_id)

    def authorize(self, issuer: str, device: Device, verb: str) -> bool:
        cred = self._creds.get(device.device_id)
        if cred is None or not cred.valid:
            return False
        allowed = self._issuers.get(issuer, [])
        return "*" in allowed or verb in allowed

    def sign(self, payload: str) -> str:
        return hmac.new(self.secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()

    def verify(self, payload: str, signature: str) -> bool:
        return hmac.compare_digest(self.sign(payload), signature)

    def check_data_level(self, level: DataLevel, max_level: DataLevel) -> bool:
        order = [DataLevel.D0, DataLevel.D1, DataLevel.D2, DataLevel.D3]
        return order.index(level) <= order.index(max_level)
