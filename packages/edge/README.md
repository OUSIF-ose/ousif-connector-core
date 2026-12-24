# 只读边缘代理：公共部分

> 边缘代理运行在设备旁边的电脑上，读取设备状态，上报给连接器。它不开端口，不接收指令，不发送任何动作。
>
> 这里是所有厂商共用的部分。每个型号自己的读取程序放在 `adapters/<厂商>/edge/`。

接线、装 SDK 和分阶段测试，请按 `ousif-docs` 的[设备接入手册](https://github.com/OUSIF-ose/ousif-docs/tree/main/devices)做。本页只说明程序本身。

| 文件 | 用途 |
| --- | --- |
| `ousif_edge.py` | 读配置、登记设备、定时上报、断线处理、核对状态。只用 Python 标准库，要求 Python 3.10 以上 |
| `device-state.schema.json` | 通用状态字段：所有厂商用同一套名称、单位和含义 |
| `binding.schema.json` | 接口绑定文件的格式 |
| `testing.py` | 写测试用的基类和模拟连接器 |
| `scripts/new-adapter.mjs` | 为新厂商或新型号生成一套可以运行的文件 |

## 接一个新厂商或新型号

```bash
npm run new-adapter -- acme r2      # 厂商 acme，型号 r2
```

它从 [`adapters/example`](../../adapters/example/README.md) 复制出 `adapters/acme/`，里面有设备 Profile、接口绑定、读取程序、配置和测试，用模拟的 SDK 就能运行。要填写的地方都标着 `TODO`，全部填完，`npm test` 才会通过。连接器的代码不用改：没有专用适配器的型号，`adapter_id` 写 `ousif-edge-readonly`。

完整步骤见[接入新厂商、新型号](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/new-device.md)。

## 读取程序怎么写

继承 `Reader`，写好下面几项。例子见 [`rover_readonly.py`](../../adapters/example/edge/rover_readonly.py)。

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

`ReadOnly(SDK 对象, 函数名)` 把厂商的 SDK 对象包起来，只放行列出的读取函数，其他函数一调用就报错。

## 运行

```bash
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

## 测试

```bash
npm test --workspace @ousif/edge
```

它检查公共部分和**每一个厂商**：运行各自的单元测试；核对 Profile、接口绑定和配置的格式；状态名称必须在通用表里，或以厂商名开头；不能留下 `TODO`。最后用示例设备连接一个真实的连接器进程，走完登记、上报、拒绝指令的全过程。新厂商的目录放进 `adapters/` 就会自动检查。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
