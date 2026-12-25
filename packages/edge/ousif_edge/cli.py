"""The command line of the package: `ousif-edge`, or `python3 -m ousif_edge`.

    ousif-edge new acme r2        the files of a new vendor or a further model
    ousif-edge example            the complete example vendor, to rehearse without a robot
    ousif-edge check              tests, formats, names and open points of every vendor under ./adapters
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import ConfigError, __version__, plain_output
from . import checks, scaffold


def main(arguments: list[str] | None = None) -> int:
    plain_output()
    parser = argparse.ArgumentParser(prog="ousif-edge", description="OUSIF 只读边缘代理：为新设备生成适配文件，并在登记真机之前检查它们")
    parser.add_argument("--version", action="version", version=f"ousif-edge {__version__}")
    commands = parser.add_subparsers(dest="command", metavar="命令")

    new = commands.add_parser("new", help="为新厂商或新型号生成一套可以运行的文件", description="在 adapters/厂商/ 里生成设备 Profile、接口绑定、读取程序、配置和测试。已有的文件不会被覆盖。")
    new.add_argument("vendor", metavar="厂商", help="小写英文字母和数字，例如 acme")
    new.add_argument("model", metavar="型号", help="小写英文字母、数字和连字符，例如 r2、scout-pro")
    new.add_argument("--interface", default="sdk", choices=list(scaffold.KINDS), help="设备提供哪种接口：" + "；".join(f"{name} 是{kind.interface}" for name, kind in scaffold.KINDS.items()) + "。默认 sdk")

    example = commands.add_parser("example", help="复制完整的示例厂商，没有真机时用来演练", description="在 adapters/example/ 里生成示例厂商的全部文件。示例设备并不存在，由一个模拟的 SDK 代替，可以直接运行。")

    check = commands.add_parser("check", help="检查测试、Profile、接口绑定、配置、状态名称和没填的地方", description="逐个厂商检查 adapters/ 下的文件。全部通过返回 0，有要改的地方返回 1。")
    check.add_argument("--vendor", action="append", metavar="厂商", help="只检查这个厂商；可以写多次。默认检查全部")
    check.add_argument("--no-tests", action="store_true", help="不运行 edge/test/ 里的测试，只检查文件")

    for command in (new, example, check):
        command.add_argument("--dir", type=Path, default=Path("."), metavar="文件夹", help="adapters/ 所在的文件夹，默认是当前文件夹")

    options = parser.parse_args(arguments)
    try:
        if options.command == "new":
            written = scaffold.new(options.dir, options.vendor, options.model, options.interface)
            print(scaffold.after_new(options.vendor, options.model, written))
            return 0
        if options.command == "example":
            written = scaffold.example(options.dir)
            print(("已生成：\n" + "\n".join(f"  {file}" for file in written) if written else "adapters/example/ 已经齐全，和示例相同，没有改动。") + f"""

用模拟的设备读一次状态：
  {scaffold.python_command()} adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once""")
            return 0
        if options.command == "check":
            return checks.check(options.dir, options.vendor, tests=not options.no_tests)
    except scaffold.Refused as refusal:
        print(refusal, file=sys.stderr)
        return 1
    except ConfigError as error:
        print(f"配置有误：{error}", file=sys.stderr)
        return 2
    parser.print_help()
    return 2
