"""Builds the package of the edge agent and tries it the way a vendor meets it: installed into a fresh environment,
used in a folder outside this repository.

    python -m pip install build
    python packages/edge/scripts/build-package.py --outdir dist

CI runs this for every change, and the release workflow attaches the two files it builds to the GitHub Release.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
INSIDE = ["ousif_edge/__init__.py", "ousif_edge/__main__.py", "ousif_edge/cli.py", "ousif_edge/checks.py", "ousif_edge/scaffold.py", "ousif_edge/schema.py",
          "ousif_edge/testing.py", "ousif_edge/schemas/device-state.schema.json", "ousif_edge/schemas/binding.schema.json",
          "ousif_edge/schemas/device-profile.schema.json", "ousif_edge/templates/adapters/example/README.md",
          "ousif_edge/templates/adapters/example/profiles/rover.device-profile.json", "ousif_edge/templates/adapters/example/edge/rover_readonly.py"]


def fail(message: str) -> None:
    sys.exit(f"FAIL {message}")


def run(*command: object, cwd: Path | None = None, expect: int = 0) -> str:
    # Without PYTHONPATH, so that the installed package is tried and not this checkout.
    environment = {name: value for name, value in os.environ.items() if name not in ("PYTHONPATH", "PYTHONHOME")}
    result = subprocess.run([str(part) for part in command], cwd=cwd, capture_output=True, encoding="utf-8", errors="replace",
                            env={**environment, "PYTHONIOENCODING": "utf-8"})
    if result.returncode != expect:
        fail(f"{' '.join(str(part) for part in command)}: exit code {result.returncode}, expected {expect}\n{result.stdout}{result.stderr}")
    return result.stdout


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the ousif-edge package and try it in a fresh environment")
    parser.add_argument("--outdir", type=Path, required=True, help="where the .whl and the .tar.gz are written")
    outdir = parser.parse_args().outdir.resolve()
    version = json.loads((EDGE / "package.json").read_text(encoding="utf-8"))["version"]

    run(sys.executable, "-m", "build", "--outdir", outdir, EDGE)
    wheel, source = outdir / f"ousif_edge-{version}-py3-none-any.whl", outdir / f"ousif_edge-{version}.tar.gz"
    if not wheel.is_file() or not source.is_file():
        fail(f"expected {wheel.name} and {source.name} in {outdir}, found {sorted(file.name for file in outdir.iterdir())}")
    with zipfile.ZipFile(wheel) as archive:
        names = archive.namelist()
    with tarfile.open(source) as archive:
        names_of_source = archive.getnames()
    missing = [name for name in INSIDE if name not in names or f"ousif_edge-{version}/{name}" not in names_of_source]
    stray = [name for name in names + names_of_source if "__pycache__" in name or name.endswith(".pyc")]
    if missing or stray:
        fail(f"missing from the package: {missing}; must not be in it: {stray}")
    licences = [name for name in names if name.endswith(("/LICENSE", "/NOTICE"))]
    if len(licences) != 2:
        fail(f"the wheel must carry LICENSE and NOTICE, found {licences}")

    with tempfile.TemporaryDirectory(prefix="ousif-edge-") as folder:
        environment, work = Path(folder, "environment"), Path(folder, "work")
        # From the interpreter itself, also when this script runs inside an environment of its own.
        run(os.path.realpath(getattr(sys, "_base_executable", None) or sys.executable), "-m", "venv", environment)
        programs = environment / ("Scripts" if os.name == "nt" else "bin")
        run(programs / "python", "-m", "pip", "install", "--quiet", "--no-index", "--disable-pip-version-check", wheel)
        work.mkdir()
        command = programs / "ousif-edge"
        if run(command, "--version", cwd=work).strip() != f"ousif-edge {version}":
            fail(f"the installed command does not report version {version}")
        if not Path(run(programs / "python", "-c", "import ousif_edge; print(ousif_edge.__file__)", cwd=work).strip()).is_relative_to(environment.resolve()):
            fail("the package that was tried is not the installed one")
        run(command, "new", "acme", "r2", cwd=work)
        state = json.loads(run(programs / "python", "adapters/acme/edge/r2_readonly.py", "--config", "adapters/acme/edge/config/r2.example.json", "--once", cwd=work))
        if "battery_percent" not in state:
            fail(f"the reader of a new vendor did not print a state: {state}")
        if "TODO" not in run(command, "check", "--vendor", "acme", cwd=work, expect=1):
            fail("the check of a new vendor must list the open points of the template")
        run(command, "example", cwd=work)
        run(command, "check", "--vendor", "example", cwd=work)
    print(f"PASS {wheel.name} and {source.name}: built, installed into a fresh environment, and new, example and check tried outside the repository")


if __name__ == "__main__":
    main()
