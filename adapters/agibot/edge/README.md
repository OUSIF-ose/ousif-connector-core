# 只读边缘代理

> 运行在机器人旁边的电脑上，通过厂商 SDK 读取状态，上报给连接器。不开端口，不接收指令，不发送任何动作。

接线、装 SDK、逐步测试，请按 `ousif-docs` 的设备手册做：[D1 Ultra](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/agibot-d1-ultra.md)、[灵犀 X2](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/agibot-x2.md)。本页只说明程序本身。

**现状**：用模拟的 SDK 和 ROS 2 做过自动测试；D1 程序还加载过官方 SDK 0.2.7 的库文件，能正确调用。**两个程序都还没有在真实机器人上运行过。**

| 文件 | 用途 |
| --- | --- |
| `d1_readonly.py` | D1 Ultra：调用官方 HighLevel 的 7 个连接和读取函数，其他函数调不到 |
| `x2_readonly.py` | 灵犀 X2：订阅 3 个 ROS 2 状态话题，不发布话题，不调用服务 |
| `ousif_edge.py` | 两者共用的配置、上报和断线处理，只用 Python 标准库 |
| `config/*.example.json` | 配置示例 |
| `systemd/ousif-edge-x2.service.example` | X2 的开机自启示例。D1 故意没有，见下方警告 |
| `../profiles/*.device-profile.json` | 设备 Profile 示例，登记设备时使用 |

> [!WARNING]
> D1 一连上 SDK，遥控器就失去控制权，即使只读状态也一样；程序退出约 3 秒后，机器狗会进入阻尼并趴下。所以必须先让机器狗趴在地上、清空周围 1 米，再由现场人员手动启动，并加上参数 `--robot-is-lying-down`。

## 运行

```bash
export OUSIF_API_KEY=实验室连接器的密钥      # 不要写进配置文件

# 先只读一次，不连接连接器
python3 d1_readonly.py --config /etc/ousif/d1-ultra.json --robot-is-lying-down --once
python3 x2_readonly.py --config /etc/ousif/x2-ultra.json --once

# 持续上报，并把每次读到的状态存成测试记录；按 Ctrl+C 停止
python3 d1_readonly.py --config /etc/ousif/d1-ultra.json --robot-is-lying-down --record d1.jsonl
python3 x2_readonly.py --config /etc/ousif/x2-ultra.json --record x2.jsonl
```

| 退出码 | 含义 |
| --- | --- |
| 0 | 正常结束 |
| 1 | 指定了 `--samples`，但一次都没有上报成功 |
| 2 | 配置、Profile 或环境有误，提示会写明改哪里 |
| 3 | 连不上设备 |

读不到设备时，程序不会重复上报旧数据；连接器 15 秒收不到新状态，就把设备显示为离线。

## 测试

```bash
python3 -m unittest discover -s adapters/agibot/edge/test     # 只测代理
npm test --workspace @ousif/adapter-agibot                    # 另外和真实的连接器进程一起测
```

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
