"""Four demo scenario interfaces (D9).

S1 城市治理及治安巡逻
S2 物流综合配送
S3 文旅景区及商超融合
S4 应急救援联动 (bonus, aligns with 2026 risk-reduction guidance)
"""
from __future__ import annotations

from typing import Any, Dict, List

from ousif_core import Command, Device, TaskState, new_id
from connector_hub import ConnectorHub
from worldmodel_bridge import WorldModelBridge


class ScenarioResult:
    def __init__(self, scenario_id: str):
        self.scenario_id = scenario_id
        self.steps: List[Dict[str, Any]] = []
        self.success = True

    def add(self, verb: str, target: str, result: Any) -> None:
        self.steps.append({"verb": verb, "target": target,
                           "state": getattr(result, "state", None),
                           "accepted": getattr(result, "accepted", False),
                           "message": getattr(result, "message", "")})
        if not getattr(result, "accepted", False):
            self.success = False

    def to_dict(self) -> Dict[str, Any]:
        return {"scenario_id": self.scenario_id, "success": self.success,
                "steps": self.steps}


class BaseScenario:
    scenario_id = "BASE"
    description = ""
    required_classes = ()

    def __init__(self, hub: ConnectorHub, world: WorldModelBridge):
        self.hub = hub
        self.world = world

    def devices(self) -> List[Device]:
        return [d for d in self.hub.devices.values()
                if d.device_class.value in self.required_classes]

    def run(self) -> ScenarioResult:
        raise NotImplementedError

    def _cmd(self, target: str, verb: str, **payload) -> Any:
        return self.hub.emit(Command(new_id("cmd"), verb, target,
                                     payload=payload, issuer="scenario"))


class UrbanPatrolScenario(BaseScenario):
    """S1: UAV patrol + UGV ground check + robot-dog last-mile inspection."""
    scenario_id = "S1-URBAN-PATROL"
    description = "城市治理及治安巡逻：空中巡查、地面核验、机器狗近距离巡检"
    required_classes = ("UAV", "UGV", "ROBOT_DOG")

    def run(self) -> ScenarioResult:
        r = ScenarioResult(self.scenario_id)
        self.world.update({"crowd_density": 30, "wind_ms": 5})
        pred = self.world.predict("PATROL.START")
        for d in self.devices():
            verb = "TAKEOFF" if d.device_class.value == "UAV" else "PATROL.START"
            if pred.confidence < 0.7:
                r.add(verb, d.device_id, self._cmd(d.device_id, "STATUS.GET"))
            else:
                r.add(verb, d.device_id, self._cmd(d.device_id, verb))
                r.add("CAPTURE.IMAGE", d.device_id,
                      self._cmd(d.device_id, "CAPTURE.IMAGE"))
        return r


class LogisticsScenario(BaseScenario):
    """S2: UAV trunk line + UGV last mile + embodied robot handover."""
    scenario_id = "S2-LOGISTICS"
    description = "物流综合配送：无人机干线、无人车支线、机器人末端交接"
    required_classes = ("UAV", "UGV", "ROBOT")

    def run(self) -> ScenarioResult:
        r = ScenarioResult(self.scenario_id)
        self.world.update({"crowd_density": 10, "wind_ms": 7})
        for d in self.devices():
            r.add("DELIVERY.PICKUP", d.device_id,
                  self._cmd(d.device_id, "DELIVERY.PICKUP"))
            r.add("MOVE.TO", d.device_id,
                  self._cmd(d.device_id, "MOVE.TO", destination="hub"))
            r.add("DELIVERY.DROPOFF", d.device_id,
                  self._cmd(d.device_id, "DELIVERY.DROPOFF"))
        return r


class ResortMallScenario(BaseScenario):
    """S3: resort / mall融合：机器狗互动、机器人导览、UAV航拍."""
    scenario_id = "S3-RESORT-MALL"
    description = "文旅景区及商超融合：机器狗互动、具身机器人导览、无人机航拍"
    required_classes = ("ROBOT_DOG", "ROBOT", "UAV")

    def run(self) -> ScenarioResult:
        r = ScenarioResult(self.scenario_id)
        self.world.update({"crowd_density": 68, "wind_ms": 3})
        pred = self.world.predict("INVOKE.FUNCTION")
        for d in self.devices():
            if "crowd_density_high" in pred.warnings and d.device_class.value == "UAV":
                r.add("SENSE.SCAN", d.device_id,
                      self._cmd(d.device_id, "SENSE.SCAN"))
                continue
            r.add("INVOKE.FUNCTION", d.device_id,
                  self._cmd(d.device_id, "INVOKE.FUNCTION",
                            function_id="fn.carry.deliver"))
        return r


class EmergencyScenario(BaseScenario):
    """S4: emergency response, risk-first with world-model pre-simulation."""
    scenario_id = "S4-EMERGENCY"
    description = "应急救援联动：灾情侦察、通信中继、物资投送、紧急停止"
    required_classes = ("UAV", "UGV", "ROBOT_DOG", "USV")

    def run(self) -> ScenarioResult:
        r = ScenarioResult(self.scenario_id)
        self.world.update({"crowd_density": 5, "wind_ms": 14})
        pred = self.world.predict("EMERGENCY.DEPLOY")
        for d in self.devices():
            if "high_wind" in pred.warnings and d.device_class.value == "UAV":
                r.add("STATUS.GET", d.device_id,
                      self._cmd(d.device_id, "STATUS.GET"))
                continue
            verb = ("COMM.RELAY" if d.device_class.value == "UAV"
                    else "DELIVERY.DROPOFF")
            verb = verb if verb in ("DELIVERY.DROPOFF",) else "SENSE.SCAN"
            r.add(verb, d.device_id, self._cmd(d.device_id, verb))
        # Stop override always available.
        first = self.devices()
        if first:
            r.add("EMERGENCY.STOP", first[0].device_id,
                  self.hub.stop(first[0].device_id, "operator"))
        return r


SCENARIOS = [UrbanPatrolScenario, LogisticsScenario, ResortMallScenario, EmergencyScenario]
