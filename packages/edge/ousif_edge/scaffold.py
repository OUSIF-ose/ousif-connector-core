"""Creates the files of a new vendor or a further model from the example vendor. Nothing is overwritten.

    ousif-edge new acme r2                         vendor acme, model r2, with an SDK of the vendor
    ousif-edge new acme x1 --interface mavlink     a device that speaks a standard protocol needs no reading code
    ousif-edge example                             the complete example vendor, to rehearse without a robot

The example vendor in templates/adapters/example has one imaginary model for each kind of interface. Facts about a
device are never copied from it: a wrong stop method in a Profile is worse than none, so they become TODO.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
from pathlib import Path
from typing import Callable, NamedTuple

TEMPLATES = Path(__file__).resolve().parent / "templates"
EXAMPLE = TEMPLATES / "adapters/example"
GUIDE = "https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/new-device.md"


class Kind(NamedTuple):
    """One kind of interface: which model of the example vendor is copied, and how its files are turned into a start."""
    model: str  # the model of the example vendor
    english: str
    chinese: str
    interface: str  # for the list of kinds in the help
    protocol: bool = True  # False: the vendor has an SDK of its own, so the binding and the reader hold facts about it
    shared: tuple[str, ...] = ()  # files that the models of one vendor share; kept when a further model is added
    config: tuple[tuple[str, str], ...] = ()  # in the configuration file: (regular expression, what replaces it)
    binding: tuple[tuple[str, str], ...] = ()  # the same for the binding file


TODO_MODES = '"modes": {"TODO": "飞控的模式代码和名称，例如 \\"4\\": \\"HOLD\\"。不知道就写成 {}"}'
KINDS = {
    "sdk": Kind("rover", "Example Rover", "示例巡检车", "厂商自己的 SDK", protocol=False, shared=("edge/fake_sdk/example_sdk.py",),
                config=((r'"robot_ip": "[^"]*"', '"robot_ip": "TODO 设备地址"'),)),
    "mavlink": Kind("drone", "Example Drone", "示例无人机", "MAVLink 遥测，例如 ArduPilot、PX4 飞控", config=((r'"modes": \{[^}]*\}', TODO_MODES),)),
    "vda5050": Kind("agv", "Example AGV", "示例搬运车", "VDA 5050 的搬运机器人和 AGV",
                    config=((r'"broker": "[^"]*"', '"broker": "TODO MQTT 代理的地址，写成 mqtt://地址:端口，用 TLS 时写 mqtts://"'),
                            (r'"topic": "[^"]*"', '"topic": "TODO 这台设备的主题前缀，例如 uagv/v2/厂商/序列号"'))),
    "ros2": Kind("helper", "Example Helper", "示例服务机器人", "ROS 2 的标准消息，例如 BatteryState、Odometry、JointState",
                 config=((r'\n\s*"joints": \[[^\]]*\],', ""),),  # without it, the joints are reported in the order of the message
                 binding=((r'"conversion": "按配置里 joints [^"]*"', '"conversion": "TODO 关节的名称和顺序。要固定顺序，就在配置里加一项 joints 列出名称"'),)),
}

PROFILE_BLANKS = {
    "device_type": "TODO", "vendor": "TODO 厂商名称", "model": "TODO 铭牌上的准确型号", "firmware_version": "TODO 在设备上查到的版本",
    "endpoint": "TODO 从实验室电脑访问设备用的地址", "minimal_risk_state": "TODO", "vendor_sdk": "TODO 厂商 SDK、协议或接口文档的名称和版本",
    "onsite_stop": "TODO 现场人员不靠电脑怎么让它停下来：按哪个键，设备会变成什么样",
}


class Refused(Exception):
    """Nothing was written; the message says why."""


def blank(text: str, name: str, value: str, every: bool = False) -> str:
    return re.sub(rf'("{name}": )"[^"]*"', lambda found: found.group(1) + json.dumps(value, ensure_ascii=False), text, count=0 if every else 1)


def profile(text: str, _kind: Kind) -> str:
    for name, value in PROFILE_BLANKS.items():
        text = blank(text, name, value)
    return re.sub(r'"performance": \{[^}]*\}', '"performance": {}', text, count=1)


def binding(text: str, kind: Kind) -> str:
    text = blank(text, "status_note", "TODO 资料来源和核对日期")
    if kind.protocol:
        # What the protocol defines stays; what only this device can tell becomes a question.
        for pattern, replacement in kind.binding:
            text = re.sub(pattern, lambda _found: replacement, text, count=1)
        return blank(text, "runtime", "TODO 设备上的固件或软件，名称和版本")
    text = blank(text, "(?:version|manual|runtime|手册)", "TODO", every=True)
    text = blank(text, "vendor_(?:method|sdk)", "TODO", every=True)
    text = blank(text, "(?:name|returns|conversion|precondition|effect|note|coordinate_frame)", "TODO", every=True)
    return text.replace('"note": "TODO"', '"note": "TODO 连接和断开时设备会做什么。遥控器会失去控制权的，takes_control 改成 true"', 1)


def program(text: str, kind: Kind) -> str:
    if kind.protocol:
        # The reader itself is done; only the sentences about the example go.
        text = text.replace(", a device that does not exist and speaks", ", which speaks", 1)
        return re.sub(r" `ousif-edge new [^`]*` copies this file\.", "", text, count=1)
    opening = f'''"""Read-only edge agent for the {kind.english}.

TODO 连接和断开时设备会做什么，连接前要不要先处于安全姿态 / what the device does when the agent connects and disconnects

    python3 {kind.model}_readonly.py --config config/{kind.model}.example.json --once
"""'''
    return re.sub(r'^"""Read-only[\s\S]*?"""$', lambda _found: opening, text, count=1, flags=re.MULTILINE)


def stand_in(text: str, _kind: Kind) -> str:
    opening = '''"""Stands in for the vendor SDK in the tests.

TODO 改成与厂商 SDK 相同的函数、单位和返回值 / give it the functions, units and return values of the vendor SDK
"""'''
    return re.sub(r'^"""[\s\S]*?"""$', lambda _found: opening, text, count=1, flags=re.MULTILINE)


def config(text: str, kind: Kind) -> str:
    for pattern, replacement in kind.config:
        text = re.sub(pattern, lambda _found: replacement, text, count=1)
    return text


def unchanged(text: str, _kind: Kind) -> str:
    return text


def parts(kind: Kind) -> list[tuple[str, Callable[[str, Kind], str]]]:
    model = kind.model
    return [(f"profiles/{model}.device-profile.json", profile), (f"bindings/{model}.binding.json", binding),
            (f"edge/config/{model}.example.json", config), (f"edge/{model}_readonly.py", program), (f"edge/test/test_{model}.py", unchanged),
            *((file, stand_in) for file in kind.shared)]


def renamer(vendor: str, model: str, kind: Kind) -> Callable[[str], str]:
    module = model.replace("-", "_")
    reader = "".join(part[0].upper() + part[1:] for part in model.split("-"))
    label = f"{vendor.upper()} {model.upper()}"
    old = kind.model
    pairs = [(f"example-{old}", f"{vendor}-{model}"), (kind.english, label), (kind.chinese, label), ("adapters/example", f"adapters/{vendor}"),
             ("example_", f"{vendor}_"), (old.capitalize(), reader), (f"{old}_readonly", f"{module}_readonly"), (f"test_{old}", f"test_{module}"),
             (f'"{old}"', f'"{model}"'), (f"{old}.", f"{model}.")]

    def rename(text: str) -> str:
        for before, after in pairs:
            text = text.replace(before, after)
        return text
    return rename


def new(folder: Path, vendor: str, model: str, kind_name: str = "sdk") -> list[str]:
    """Writes the files of adapters/<vendor> for one model and returns their names. Raises Refused and writes nothing otherwise."""
    if not re.fullmatch(r"[a-z][a-z0-9]{1,30}", vendor) or not re.fullmatch(r"[a-z][a-z0-9-]{0,30}", model):
        raise Refused("用法：ousif-edge new 厂商 型号\n厂商用小写英文字母和数字，例如 acme；型号还可以用连字符，例如 r2、scout-pro。都以字母开头。")
    if vendor == "example":
        raise Refused("example 是模板自己的名字，请写实际的厂商")
    if kind_name not in KINDS:
        raise Refused(f"没有 {kind_name} 这种接口。可以用的有：{'、'.join(KINDS)}")
    kind = KINDS[kind_name]
    rename = renamer(vendor, model, kind)
    target = Path(folder, "adapters", vendor)
    files = [(rename(file), rename(edit((EXAMPLE / file).read_text(encoding="utf-8"), kind))) for file, edit in parts(kind)]
    shared = {rename(file) for file in kind.shared}
    present = [file for file, _text in files if file not in shared and (target / file).exists()]
    if present:
        raise Refused("已经有这些文件，没有改动：\n" + "\n".join(f"  adapters/{vendor}/{file}" for file in present))
    written = []
    for file, text in files:
        if not (target / file).exists():
            (target / file).parent.mkdir(parents=True, exist_ok=True)
            (target / file).write_text(text, encoding="utf-8", newline="\n")
            written.append(f"adapters/{vendor}/{file}")
    return written


def example(folder: Path) -> list[str]:
    """Copies the complete example vendor to adapters/example and returns the names of the files that were missing.

    Files that are there with the same content are left alone, so the command can be run again. One that differs is
    never overwritten: then nothing is written and Refused names it.
    """
    target = Path(folder, "adapters/example")
    files = sorted(file for file in EXAMPLE.rglob("*") if file.is_file() and "__pycache__" not in file.parts and file.suffix != ".pyc")
    changed = [file.relative_to(EXAMPLE).as_posix() for file in files
               if (target / file.relative_to(EXAMPLE)).exists() and (target / file.relative_to(EXAMPLE)).read_bytes() != file.read_bytes()]
    if changed:
        raise Refused("这些文件已经存在，而且内容和示例不同，没有改动：\n" + "\n".join(f"  adapters/example/{file}" for file in changed))
    files = [file for file in files if not (target / file.relative_to(EXAMPLE)).exists()]
    for file in files:
        copy = target / file.relative_to(EXAMPLE)
        copy.parent.mkdir(parents=True, exist_ok=True)
        copy.write_bytes(file.read_bytes())
    return [f"adapters/example/{file.relative_to(EXAMPLE).as_posix()}" for file in files]


def python_command() -> str:
    """How to start the Python that has this package: its short name where that reaches it, its full path otherwise."""
    name = Path(sys.executable).name
    found = shutil.which(name)
    # The same file by its path: a link from another environment leads to the same program without this package.
    if found and os.path.normcase(os.path.abspath(found)) == os.path.normcase(os.path.abspath(sys.executable)):
        return name
    return f'"{sys.executable}"' if " " in sys.executable else sys.executable


def after_new(vendor: str, model: str, written: list[str]) -> str:
    module = model.replace("-", "_")
    return f"""已生成：
{chr(10).join(f'  {file}' for file in written)}

现在就能用模拟的设备运行：
  {python_command()} adapters/{vendor}/edge/{module}_readonly.py --config adapters/{vendor}/edge/config/{model}.example.json --once

接下来逐项填写。下面的命令列出还没有填的地方，全部填完才能登记真机：
  ousif-edge check --vendor {vendor}

每一步怎么做：{GUIDE}"""
