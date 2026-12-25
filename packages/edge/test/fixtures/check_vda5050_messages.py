"""Checks what the stand-in for a VDA 5050 vehicle publishes against the official JSON schemas of versions 2.1.0 and 3.0.1.

The schemas are not part of this repository. Run this when ousif_edge/sim/vda5050.py changes:

    git clone https://github.com/VDA5050/VDA5050.git
    pip install jsonschema
    python3 packages/edge/test/fixtures/check_vda5050_messages.py VDA5050
"""
import json
import subprocess
import sys
from pathlib import Path

import jsonschema

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from ousif_edge.sim.vda5050 import Broker  # noqa: E402

checkout = sys.argv[1]
failures = 0
for version, reference in (("2.1.0", "origin/release/2.1.0"), ("3.0.1", "origin/release/3.0.1")):
    broker = Broker(version)
    vehicle = broker.vehicle
    vehicle.silent = True
    cases = {"connection": json.loads(broker.retained[f"{vehicle.topic}/connection"]), "state": vehicle.state(),
             "visualization": {**vehicle.head(), **({"referenceStateHeaderId": 1} if vehicle.third else {}), **vehicle.motion()}}
    vehicle.values = {"errors": [{"errorType": "E-STOP", "errorLevel": "FATAL", "errorDescription": "x"}], "paused": True}
    cases["state with an error"] = vehicle.state()
    broker.close()
    for name, message in cases.items():
        text = subprocess.run(["git", "-C", checkout, "show", f"{reference}:json_schemas/{name.split()[0]}.schema"], capture_output=True, text=True, check=True).stdout
        errors = sorted(jsonschema.validators.validator_for(json.loads(text))(json.loads(text)).iter_errors(message), key=str)
        failures += len(errors)
        print(f"{'PASS' if not errors else 'FAIL'} VDA 5050 {version} {name}" + "".join(f"\n     {'/'.join(map(str, error.path))}: {error.message}" for error in errors))
sys.exit(1 if failures else 0)
