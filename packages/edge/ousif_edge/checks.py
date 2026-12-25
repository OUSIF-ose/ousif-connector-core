"""The checks that the adapter of every vendor passes before a device is registered.

    ousif-edge check            every vendor under ./adapters
    ousif-edge check --vendor acme

For each vendor: its unit tests, the format of its Profiles, bindings and configuration, the names of its states, and
that no placeholder of the template is left. The folder is laid out as `ousif-edge new` creates it:

    adapters/<vendor>/profiles/<model>.device-profile.json
    adapters/<vendor>/bindings/<model>.binding.json
    adapters/<vendor>/edge/<model>_readonly.py, edge/config/<model>.example.json, edge/test/test_*.py
"""
from __future__ import annotations

import functools
import os
import re
import subprocess
import sys
from pathlib import Path

from . import STATE_FIELDS, ConfigError, load_json
from .schema import Schema

PACKAGE = Path(__file__).resolve().parent
EXAMPLE = "example"  # the vendor of the template: its placeholders are meant to be there


@functools.lru_cache(maxsize=None)
def schema(name: str) -> Schema:
    return Schema(load_json(PACKAGE / "schemas" / f"{name}.schema.json", f"{name} 的格式定义"))


def vendors_in(folder: Path) -> list[str]:
    adapters = Path(folder, "adapters")
    return sorted(item.name for item in adapters.iterdir() if (item / "edge").is_dir()) if adapters.is_dir() else []


def files_of(adapter: Path) -> list[Path]:
    return sorted(file for file in adapter.rglob("*") if file.is_file() and "__pycache__" not in file.parts and file.suffix != ".pyc")


def problems_of(folder: Path, vendor: str) -> list[str]:
    """What is wrong with the files of one vendor, one line per finding. Empty when everything fits."""
    adapter = Path(folder, "adapters", vendor)
    found: list[str] = []

    def known(name: str) -> bool:
        return name in STATE_FIELDS or name.startswith(f"{vendor}_")

    def read(file: Path, place: str) -> dict | None:
        try:
            return load_json(file, place)
        except ConfigError as error:
            found.append(str(error))
            return None

    programs = [file.read_text(encoding="utf-8") for file in sorted((adapter / "edge").glob("*_readonly.py"))]
    mapped: set[str] = set()
    for file in sorted((adapter / "bindings").glob("*.binding.json")):
        place = f"bindings/{file.name}"
        binding = read(file, place)
        if binding is None:
            continue
        found += [f"{place}：{problem}" for problem in schema("binding").problems(binding)]
        for entry in binding.get("state", []) if isinstance(binding.get("state"), list) else []:
            name = entry.get("ousif") if isinstance(entry, dict) else None
            if isinstance(name, str):
                mapped.add(name)
                if not known(name):
                    found.append(f"{place}：{name} 不是通用状态字段，也不是以 {vendor}_ 开头的厂商状态")

    profiles = sorted((adapter / "profiles").glob("*.device-profile.json"))
    if not profiles:
        found.append("profiles/：没有 *.device-profile.json")
    for file in profiles:
        place = f"profiles/{file.name}"
        model = file.name.removesuffix(".device-profile.json")
        profile = read(file, place)
        if profile is None:
            continue
        wrong = schema("device-profile").problems(profile)
        if wrong:
            found += [f"{place}：{problem}" for problem in wrong]
            continue
        if profile["security"]["trust_state"] != "TEST_UNTRUSTED":
            found.append(f"{place}：security.trust_state 须为 TEST_UNTRUSTED，这里登记的是只读测试的真机")
        if not profile["profile_id"].startswith(f"{vendor}-"):
            found.append(f"{place}：profile_id 须以 {vendor}- 开头")
        for name in profile["capabilities"]["properties"]:
            if not known(name):
                found.append(f"{place}：{name} 不是通用状态字段，也不是以 {vendor}_ 开头的厂商状态")
            if name not in mapped:
                found.append(f"{place}：{name} 没有写进任何一份接口绑定")
        program = next((text for text in programs if f'profile_id = "{profile["profile_id"]}"' in text), None)
        if program is None:
            found.append(f'edge/：没有哪个 *_readonly.py 写着 profile_id = "{profile["profile_id"]}"')
        written = re.search(r'^ {4}adapter_id = "([^"]+)"', program or "", re.MULTILINE)
        if profile["interfaces"]["adapter_id"] != (written.group(1) if written else "ousif-edge-readonly"):
            found.append(f"{place}：interfaces.adapter_id 与读取程序的 adapter_id 不一致")
        config = adapter / "edge/config" / f"{model}.example.json"
        settings = read(config, f"edge/config/{config.name}") if config.is_file() else None
        if settings is None or Path(str(settings.get("profile", ""))).name != file.name:
            found.append(f"edge/config/{model}.example.json：没有这个文件，或者它的 profile 不是 {file.name}")

    if vendor != EXAMPLE:
        for file in files_of(adapter):
            if file.stat().st_size > 1_000_000:
                continue
            try:
                lines = file.read_text(encoding="utf-8").split("\n")
            except UnicodeDecodeError:  # a library or another file that is not text
                continue
            open_points = [str(number) for number, text in enumerate(lines, 1) if "TODO" in text]
            if open_points:
                found.append(f"{file.relative_to(adapter).as_posix()}：第 {'、'.join(open_points)} 行的 TODO 还没有填")
    return found


def unit_tests(folder: Path, vendor: str) -> str | None:
    """Runs the tests of one vendor in a process of their own. Returns what failed, or None."""
    tests = Path(folder, "adapters", vendor, "edge/test")
    if not tests.is_dir():
        return "edge/test/：没有测试"
    # The tests must find this package also when it runs from a checkout and is not installed.
    paths = [str(PACKAGE.parent), *filter(None, os.environ.get("PYTHONPATH", "").split(os.pathsep))]
    result = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", str(tests)], capture_output=True, text=True, encoding="utf-8",
                            errors="replace", timeout=600, env={**os.environ, "PYTHONPATH": os.pathsep.join(paths), "PYTHONDONTWRITEBYTECODE": "1", "PYTHONIOENCODING": "utf-8"})
    if not re.search(r"Ran [1-9]\d* tests?", result.stderr) and "Error" not in result.stderr:  # Python 3.12 and later end with code 5 here
        return "edge/test/：一个测试也没有运行"
    return f"edge/test/：测试没有通过\n{result.stderr.strip()}" if result.returncode != 0 else None


def check(folder: Path, vendors: list[str] | None = None, tests: bool = True) -> int:
    """Checks the vendors and prints the findings. Returns the exit code: 0 everything fits, 1 something to change, 2 nothing to check."""
    present = vendors_in(folder)
    missing = [vendor for vendor in vendors or [] if vendor not in present]
    if missing or not present:
        print(f"在 {Path(folder, 'adapters')} 里没有找到{'厂商 ' + '、'.join(missing) if missing else '任何厂商的文件'}。先用 ousif-edge new 厂商 型号 生成，或者用 --dir 指明上一级文件夹", file=sys.stderr)
        return 2
    failed = 0
    for vendor in vendors or present:
        found = problems_of(folder, vendor)
        broken = unit_tests(folder, vendor) if tests else None
        if broken:
            found.append(broken)
        if found:
            failed += 1
            print(f"{vendor}：有 {len(found)} 处要改")
            for line in found:
                print(f"  adapters/{vendor}/{line}")
        else:
            print(f"{vendor}：通过。{'测试、' if tests else ''}Profile、接口绑定、配置和状态名称都符合规定")
    return 1 if failed else 0
