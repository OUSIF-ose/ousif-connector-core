"""The command line of the package: `ousif-edge`, or `python3 -m ousif_edge`.

    ousif-edge new acme r2        the files of a new vendor or a further model
    ousif-edge example            the complete example vendor, to rehearse without a robot
    ousif-edge check              tests, formats, names and open points of every vendor under ./adapters
    ousif-edge verify READER --config FILE    test stages 0 and 1 for one device, with a report
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import ConfigError, __version__, plain_output
from . import checks, scaffold, verify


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

    stages = commands.add_parser(
        "verify", help="对一台设备做阶段 0、1 的自检，并生成测试报告", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="阶段 0（桌面核对）：配置、设备 Profile 和读取程序对得上，没有留着没填的项目。不需要设备。\n"
                    "阶段 1（只读连通）：读一次状态；开始上报，确认连接器把设备登记为只读的真机、拒绝停止指令和控制租约；持续上报 10 分钟；\n"
                    "请你断开设备再接回，确认 20 秒内显示离线、接回后自动恢复；最后停止上报。\n"
                    "阶段 1 需要设备、实验室的连接器、环境变量 OUSIF_API_KEY，以及一个能在设备旁操作的人。",
        epilog="读取程序自己的参数写在 -- 后面，例如：ousif-edge verify x_readonly.py --config x.json -- --robot-is-lying-down\n"
               "返回值：0 自动检查全部通过；1 有没通过的；3 全部通过，但只算演练（数据来自模拟的设备，或者 --minutes 少于 10），不能作为真机通过阶段 1 的证据。\n"
               "电量和模式是否与设备一致、设备有没有动作，程序看不到：报告里留给现场人员确认和签字。")
    stages.add_argument("reader", type=Path, metavar="读取程序", help="例如 adapters/acme/edge/r2_readonly.py")
    stages.add_argument("--config", type=Path, required=True, metavar="配置文件", help="边缘代理的配置文件，与平时运行读取程序时相同")
    stages.add_argument("--stage", type=int, choices=(0, 1), default=1, help="做到哪个阶段：0 只做桌面核对；默认 1")
    stages.add_argument("--minutes", type=float, default=10, metavar="分钟", help="阶段 1 持续上报多久，默认 10。少于 10 分钟的不满足阶段 1 的通过标准")
    stages.add_argument("--report", type=Path, metavar="文件夹", help="报告放在哪里；默认在当前文件夹新建 ousif-verify-设备编号-时间")
    stages.add_argument("--operator", action="append", default=[], metavar="姓名", help="操作人员，写进报告；可以写多次")
    stages.add_argument("--place", default="", metavar="地点", help="测试地点，写进报告")

    arguments = list(sys.argv[1:] if arguments is None else arguments)
    for_reader: list[str] = []
    if "--" in arguments:  # what follows is for the reader program; the argparse of older Pythons does not hand it on from a subcommand
        arguments, for_reader = arguments[:arguments.index("--")], arguments[arguments.index("--") + 1:]
    options = parser.parse_args(arguments)
    if for_reader and options.command != "verify":
        parser.error("只有 verify 接受 -- 后面的参数")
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
        if options.command == "verify":
            return verify.verify(options.reader, options.config, options.stage, options.minutes, report=options.report, operators=options.operator,
                                 place=options.place, extra=for_reader)
    except scaffold.Refused as refusal:
        print(refusal, file=sys.stderr)
        return 1
    except ConfigError as error:
        print(f"配置有误：{error}", file=sys.stderr)
        return 2
    parser.print_help()
    return 2
