# ousif-edge：只读边缘代理

> 边缘代理运行在设备旁边的电脑上，读取设备状态，上报给连接器。它不开端口，不接收指令，不发送任何动作。
>
> 这是所有厂商共用的 Python 包。每个型号自己的读取程序由厂商编写，可以放在本仓库的 `adapters/<厂商>/`，也可以放在厂商自己的仓库。

接线、装 SDK 和分阶段测试，请按 `ousif-docs` 的[设备接入手册](https://github.com/OUSIF-ose/ousif-docs/tree/main/devices)做。本页只说明程序本身。

## 安装

要求 Python 3.10 以上。运行时只用 Python 标准库，所以装好以后，实验室的电脑不联网也能用。

```bash
pip install "git+https://github.com/OUSIF-ose/ousif-connector-core.git#subdirectory=packages/edge"
ousif-edge --version
```

不能联网的电脑：发布流程会把安装包（文件名以 `.whl` 结尾）附在 [Releases](https://github.com/OUSIF-ose/ousif-connector-core/releases) 的每个版本上，0.10.0 和更早的版本没有。下载后拷到那台电脑，用 `pip install` 加文件名安装。

在本仓库里开发：`npm run edge -- check` 不用安装，直接运行这里的代码，效果与 `ousif-edge check` 相同。要直接运行某个读取程序，先在仓库根目录执行 `pip install -e packages/edge`，装上的就是这里的代码，改动立即生效。

## 命令

| 命令 | 作用 |
| --- | --- |
| `ousif-edge new` | 为新厂商或新型号生成 `adapters/<厂商>/`：设备 Profile、接口绑定、读取程序、配置和测试，用模拟的设备就能运行。`--interface` 指明设备提供哪种接口。已有的文件不会被覆盖 |
| `ousif-edge example` | 生成完整的示例厂商 `adapters/example/`。没有真机时，用它把接入过程演练一遍 |
| `ousif-edge check` | 逐个厂商检查：运行测试；核对 Profile、接口绑定和配置的格式；状态名称必须在通用表里，或以厂商名开头；列出还没有填的 `TODO`。全部通过返回 0，有要改的地方返回 1 |
| `ousif-edge verify` | 对**一台设备**做阶段 0、1 的自检，并生成测试报告。见下面的[阶段 0、1 自检](#阶段-01-自检) |

前三个命令都在当前文件夹的 `adapters/` 里工作，用 `--dir` 可以指定别的文件夹。`--help` 列出全部参数。

## 接一个新厂商或新型号

```bash
mkdir acme-ousif && cd acme-ousif    # 任何文件夹都可以，例如厂商自己的仓库
ousif-edge new acme r2               # 厂商 acme，型号 r2
python3 adapters/acme/edge/r2_readonly.py --config adapters/acme/edge/config/r2.example.json --once
ousif-edge check                     # 列出还没有填的地方
```

生成的文件是从[示例厂商](https://github.com/OUSIF-ose/ousif-connector-core/tree/main/packages/edge/ousif_edge/templates/adapters/example)复制出来的，名称都已换好。每台设备必须自己填写的内容标着 `TODO`，全部填完，`ousif-edge check` 才会通过，设备才能登记。

- 连接器的代码不用改：没有专用适配器的型号，`adapter_id` 写 `ousif-edge-readonly`。
- 厂商的 SDK 不用交给别人：读取程序在厂商自己的电脑上加载它，SDK 的位置写在配置文件里。
- 想把适配文件贡献到本仓库，就在本仓库里执行 `npm run new-adapter -- acme r2`，然后提 PR。

完整步骤见[接入新厂商、新型号](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/new-device.md)。

## 设备提供哪种接口

设备说标准协议时不用写读取代码：生成的读取程序只有几行，其余都在配置文件里。三个通用读取程序都只接收，模块里没有能向设备发指令的代码。

```bash
ousif-edge new acme x1 --interface mavlink
ousif-edge new acme t100 --interface vda5050
ousif-edge new acme m1 --interface ros2
```

| `--interface` | 适用的设备 | 读取程序做什么 | 配置里要填 | 验证到哪一步 |
| --- | --- | --- | --- | --- |
| `sdk`（默认） | 厂商有自己的 SDK | 生成一个读取类，`connect()` 和 `read()` 由你填写 | SDK 的位置、设备地址 | 每个型号自己的测试 |
| `mavlink` | ArduPilot、PX4 等飞控，以及其他发送 MAVLink 遥测的设备 | 从 UDP、TCP 或 Linux 串口读取遥测，不发送心跳、请求和指令 | `listen`、`system_id`、`modes` | 解码结果与参考实现 pymavlink 编码的报文逐项相同，pymavlink 也能读取模拟飞控发出的报文；还没有接过真飞控 |
| `vda5050` | 按 VDA 5050 2.x 或 3.x 工作的搬运机器人和 AGV | 订阅 MQTT 代理上这台车的 `state`、`connection`、`visualization`，不发布任何消息 | `broker`、`topic` | 模拟车辆的消息符合官方 JSON Schema；测试里订阅程序连接真实的 MQTT 代理 aedes；还没有接过真车 |
| `ros2` | 发布标准消息的 ROS 2 机器人 | 建一个只有订阅的节点，读电池、里程计、定位、关节、诊断和急停 | `topics`，需要时加 `joints` | 在真实的 ROS 2 环境里读过用节点代替的机器人，CI 在 Humble 和 Jazzy 里重复这项测试；还没有接过真机器人 |

- 生成的配置里 `simulate` 是 `true`：读取程序不连接设备，而是启动包里的模拟设备，所以马上能运行和测试。这时上报的每一条状态都带有提醒 `SIMULATED_SOURCE`，启动时也会提示。接真机的配置里要改成 `false`。
- MAVLink 的 `listen` 可以写 `udp://0.0.0.0:14550` 或 `tcp://192.168.1.10:5760`。Linux 上用 `serial:///dev/ttyUSB0?baud=57600` 直接读取数传电台时，请按电台设置填写波特率（8N1）。如果 `/dev/serial/by-id/` 下有这台电台的唯一链接，优先用它替换 `/dev/ttyUSB0`，避免重插后端口编号改变。程序只读串口。连接后如果拔掉电台或心跳超时，代理会重开同一路径，每次最多等 `connect_timeout_s` 秒接收心跳。只用伪终端测过，还没有接过真实电台。其他系统请把遥测转发到 UDP 或 TCP。
- MQTT 代理要用户名和密码时，放在环境变量 `OUSIF_MQTT_USERNAME` 和 `OUSIF_MQTT_PASSWORD` 里，不写进配置文件。代理用自己签发的证书时，用 `tls_ca` 指明证书文件。
- `ros2` 需要实验室电脑上装有 ROS 2，运行前先 `source` 它的 `setup.bash`；另外两种只用 Python 标准库。
- 协议里没有的状态，在生成的读取类的 `vendor_state()` 里补充，名称以厂商名开头。

## 读取程序怎么写

设备有自己的 SDK 时，继承 `Reader`，写好下面几项。例子见 [`rover_readonly.py`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/ousif_edge/templates/adapters/example/edge/rover_readonly.py)。

| 名称 | 必须写 | 作用 |
| --- | --- | --- |
| `profile_id` | 是 | 与设备 Profile 的 `profile_id` 相同，以厂商名开头。不相同就拒绝启动，避免用错 Profile |
| `source` | 是 | 数据来自厂商的哪个接口，写进每一条状态 |
| `connect()` | 是 | 连接设备。配置有误抛出 `ConfigError`，连不上抛出 `DeviceLost` |
| `read()` | 是 | 返回当前状态。读不到就抛出 `DeviceLost`，不要返回旧数据，也不要用 0 代替 |
| `close()` | 否 | 结束时断开连接 |
| `adapter_id` | 否 | 默认 `ousif-edge-readonly`。有专用适配器的型号写适配器的 ID |
| `reconnect` | 否 | 写 `True` 时，断线后自动重新连接。SDK 会自己重连的不需要 |
| `confirm` | 否 | 一连接就有反应的设备使用：现场人员必须加上指定的参数才能启动，断线后也不会自动重连 |
| `simulated` | 否 | 数据来自模拟的 SDK 时，在 `connect()` 里设为 `True`，代理会给每一条状态加上提醒 `SIMULATED_SOURCE` |

`ReadOnly(SDK 对象, 函数名)` 把厂商的 SDK 对象包起来，只放行列出的读取函数，其他函数一调用就报错。

## 运行

```bash
ousif-edge example                          # 在当前文件夹生成 adapters/example/
export OUSIF_API_KEY=实验室连接器的密钥      # 不要写进配置文件

# 先只读一次，不连接连接器；同时核对状态的名称、单位和 Profile
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once

# 持续上报，并把每次读到的状态存成测试记录；按 Ctrl+C 停止
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --record rover.jsonl
```

`--samples 3` 表示上报 3 次后退出。配置里的相对路径从配置文件所在的目录算起。

| 退出码 | 含义 |
| --- | --- |
| 0 | 正常结束 |
| 1 | 指定了 `--samples`，但一次都没有上报成功 |
| 2 | 配置、Profile 或环境有误，提示会写明改哪里 |
| 3 | 连不上设备 |

读不到设备时，程序不会重复上报旧数据；连接器 15 秒收不到新状态，就把设备显示为离线。

## 阶段 0、1 自检

`ousif-edge check` 检查的是适配文件，在仓库里做，CI 也做。`ousif-edge verify` 检查的是**一台具体的设备**，在设备旁边的电脑上做：它把[设备接入手册](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/README.md)规定的阶段 0（桌面核对）和阶段 1（只读连通）做一遍，并生成测试报告。

```bash
# 阶段 0：只核对文件，不需要设备和连接器
ousif-edge verify adapters/acme/edge/r2_readonly.py --config /etc/ousif/r2.json --stage 0

# 阶段 0 和 1：需要设备、实验室的连接器和一个能在设备旁操作的人，大约 12 分钟
export OUSIF_API_KEY=实验室连接器的密钥
ousif-edge verify adapters/acme/edge/r2_readonly.py --config /etc/ousif/r2.json --operator zhangsan --operator lisi --place lab-2
```

`--operator` 写操作人员，可以写多次；`--place` 写地点。两项都可以写中文，会原样写进报告。

| 编号 | 检查 | 通过标准 |
| --- | --- | --- |
| S0-01 至 S0-04 | 配置文件、设备 Profile 和读取程序 | 文件能读取；Profile 符合格式，登记的是只读测试的真机；没有留着没填的 `TODO`；读取程序和 Profile 是同一个型号的 |
| S1-01 | 连接器 | 可以访问，允许登记真机；这台设备此刻没有别的程序在上报 |
| S1-02、S1-03 | 读一次状态 | 读取成功，名称、单位和 Profile 对得上；读到的不是包里自带的模拟设备 |
| S1-04 | 开始上报 | 60 秒内显示在线；连接器登记的是只读的真机，Profile 摘要与桌面核对的相同 |
| S1-05、S1-06 | 向连接器发停止指令、申请控制租约。发出之前，程序等你确认有人看着设备 | 都返回 409 `LIVE_CONTROL_UNAVAILABLE`。有一项没被拒绝，自检立即停止上报 |
| S1-07 | 持续上报 10 分钟 | 连接器一直显示在线，边缘代理没有退出 |
| S1-08、S1-09 | 程序请你断开设备，再接回 | 断开后 20 秒内显示离线；接回后不重启边缘代理就恢复在线 |
| S1-10 | 停止上报 | 20 秒内显示离线 |

S1-08 只有人能做：读取程序如果在设备断开后还上报旧数据，连接器会一直显示在线，只有真的断开一次才看得出来。

有些设备一被连接就有反应，例如 SDK 会接管遥控器的控制权。这类型号的读取程序写了 `confirm`，启动时必须加上指定的参数。对它们，自检在“读一次”和“开始上报”之间停下来，等你按型号手册让设备恢复原样；断线后这类读取程序按设计不自动重连，所以 S1-09 只作记录，不算通过标准。

报告放在当前文件夹新建的 `ousif-verify-<设备编号>-<时间>/` 里，`--report` 可以指定别处：

| 文件 | 内容 |
| --- | --- |
| `report.md` | 给人看的报告：设备和环境、每项检查的通过标准和实际情况、读到的状态，以及留给现场人员填写和签字的表格 |
| `report.json` | 同样的内容，给程序用 |
| `once.json`、`samples.jsonl`、`agent.log` | 读一次得到的状态、上报期间读到的每一条状态、边缘代理的输出 |

程序看不到的事留给人确认：接在电脑上的是不是 Profile 里写的那台设备，电量和模式是否与它一致，发出停止指令时它有没有动作，固件版本是否与 Profile 一致，安全负责人是否在场。报告里这几行是空的，由现场人员填写并签字，阶段 1 才算有结论。

| 返回值 | 报告里的 `result` | 含义 |
| --- | --- | --- |
| 0 | `PASS` | 自动检查全部通过，数据不是来自模拟的设备，持续上报不少于 10 分钟 |
| 1 | `FAIL` | 有检查没有通过，提示和报告写明是哪一项 |
| 3 | `REHEARSAL` | 自动检查全部通过，但只算演练：数据来自模拟的设备，或者 `--minutes` 少于 10。报告第一行写明原因，它不能作为真机通过阶段 1 的证据 |

访问密钥不会写进报告。报告里有设备地址和人员姓名，默认内部保存。读取程序自己的参数写在 `--` 后面，例如 `ousif-edge verify … -- --robot-is-lying-down`。

## 包里有什么

| 文件 | 用途 |
| --- | --- |
| `ousif_edge/__init__.py` | 边缘代理：读配置、登记设备、定时上报、断线处理、核对状态 |
| `ousif_edge/cli.py` | 命令行 `ousif-edge` |
| `ousif_edge/scaffold.py` | 生成新厂商、新型号的文件 |
| `ousif_edge/checks.py` | 登记真机之前对适配文件的检查 |
| `ousif_edge/verify.py` | 对一台设备做阶段 0、1 的自检，生成测试报告 |
| `ousif_edge/schema.py` | 按格式定义校验文件，不依赖第三方库 |
| `ousif_edge/schemas/device-state.schema.json` | 通用状态字段：所有厂商用同一套名称、单位和含义 |
| `ousif_edge/schemas/binding.schema.json` | 接口绑定文件的格式 |
| `ousif_edge/schemas/device-profile.schema.json` | 设备 Profile 的格式，与本仓库所用版本的规范里的文件相同 |
| `ousif_edge/protocols/` | 三个通用读取程序：`mavlink.py`、`vda5050.py`、`ros2.py` |
| `ousif_edge/sim/` | 模拟的设备，配置里 `simulate` 为 `true` 时使用：飞控、MQTT 代理和车辆、ROS 2 机器人 |
| `ousif_edge/testing.py` | 写测试用的基类和模拟连接器 |
| `ousif_edge/templates/adapters/example/` | 示例厂商：每种接口一个型号，演练用，也是新厂商的模板 |
| `pyproject.toml` | 打包配置。版本号写在 `ousif_edge/__init__.py`，与 `package.json` 相同 |

## 测试

```bash
npm test --workspace @ousif/edge
```

ROS 2 读取程序另有一组测试，在装有 ROS 2 的电脑上才会运行：先 `source` ROS 2 的 `setup.bash`，再执行 `python3 -m unittest packages/edge/test/test_ros2_real.py`。它启动一个真实的 ROS 2 节点充当机器人。

上面的命令运行这个包自己的测试，再用 `ousif-edge check` 检查本仓库的**每一个厂商**和示例厂商，并核对格式校验的结论与 Ajv 相同。最后让示例厂商的四个型号各连接一次真实的连接器进程，走完登记、上报、拒绝指令的全过程，并让 `ousif-edge verify` 对着真实的连接器进程把阶段 0、1 走两遍：一遍用模拟的设备，一遍由测试充当拔线的人。新厂商的目录放进 `adapters/` 就会自动检查。CI 还会构建安装包，把它装进一个全新的环境，再把 `new`、`example`、`check` 和 `verify` 的阶段 0 各运行一遍。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
