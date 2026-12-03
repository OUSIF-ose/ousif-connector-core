"""Risk reduction platform RDP (D6): pre-event, in-event, post-event gates."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List

from ousif_core import Command, Device, RiskLevel


@dataclass
class RiskDecision:
    blocked: bool
    reason: str
    score: float
    mitigations: List[str]


class RDP:
    """Rule-based risk gate. Deterministic and auditable for demo purposes."""

    HIGH_RISK_VERBS = {"EMERGENCY.STOP", "OTA.PREPARE", "TAKEOFF", "LAND"}
    WEATHER_LIMIT = 12.0  # m/s wind

    def evaluate(self, device: Device, cmd: Command) -> RiskDecision:
        mitigations: List[str] = []
        score = 0.0

        if device.risk in (RiskLevel.L2, RiskLevel.L3):
            score += 3.0
            mitigations.append("require_human_confirm")

        if cmd.verb in self.HIGH_RISK_VERBS:
            score += 2.0
            mitigations.append("dual_authorization")

        env = cmd.payload.get("environment", {})
        wind = float(env.get("wind_ms", 0))
        if wind > self.WEATHER_LIMIT:
            score += 4.0
            mitigations.append("weather_hold")

        battery = float(env.get("battery_pct", 100))
        if battery < 20:
            score += 2.0
            mitigations.append("low_battery_rtl")

        if cmd.verb == "EMERGENCY.STOP":
            # Stop is always allowed and overrides other gates.
            return RiskDecision(False, "stop_override", 0.0, ["log_stop_evidence"])

        blocked = score >= 5.0
        reason = "risk_score_threshold" if blocked else "nominal"
        return RiskDecision(blocked, reason, score, mitigations)
