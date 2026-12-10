"""World-model / simulation bridge (D11): physical-AI prediction interface.

The bridge exposes a stable OUSIF surface so that a world model (Cosmos,
Genie, PAIWorld, GR00T-style) can be swapped without changing scenario code.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Dict, List, Optional


@dataclass
class Prediction:
    horizon_s: float
    confidence: float
    frames: List[Dict[str, Any]]
    warnings: List[str]


class WorldModelBridge:
    def __init__(self, backend: str = "rule-based"):
        self.backend = backend
        self.state: Dict[str, Any] = {}

    def update(self, observation: Dict[str, Any]) -> None:
        self.state.update(observation)

    def predict(self, action: str, horizon_s: float = 5.0) -> Prediction:
        wind = float(self.state.get("wind_ms", 0))
        crowd = int(self.state.get("crowd_density", 0))
        warnings = []
        if wind > 12:
            warnings.append("high_wind")
        if crowd > 50:
            warnings.append("crowd_density_high")
        confidence = 0.95 - min(0.3, len(warnings) * 0.15)
        frames = [{"t": round(i * horizon_s / 5, 2),
                   "state": "nominal" if not warnings else "degraded"}
                  for i in range(6)]
        return Prediction(horizon_s, round(confidence, 2), frames, warnings)

    def as_dict(self, p: Prediction) -> Dict[str, Any]:
        return {"backend": self.backend, "horizon_s": p.horizon_s,
                "confidence": p.confidence, "frames": p.frames,
                "warnings": p.warnings}
