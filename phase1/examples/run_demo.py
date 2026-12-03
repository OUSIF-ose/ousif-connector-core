"""One-shot demo: register devices, run scenarios, print audit summary."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))

from cli import build_hub
from worldmodel_bridge import WorldModelBridge
from scenarios import SCENARIOS

root = Path(__file__).parent.parent
hub = build_hub(root)
world = WorldModelBridge()
print("devices:", len(hub.list_devices()))
for cls in SCENARIOS:
    result = cls(hub, world).run()
    print(result.scenario_id, "success=", result.success, "steps=", len(result.steps))
print("audit events:", len(hub.audit_log()))
