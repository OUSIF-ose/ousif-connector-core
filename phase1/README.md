# OUSIF Connector Core — Phase 1 Reference Implementation

> OUSIF 第一期开源示范代码（v1.0 互连互操作基线）

本目录是 OUSIF「接口标准体系 + 连接器中台 + 开源社区」三位一体框架的**可执行参考实现**，按《OUSIF开发集》D1–D12 收敛为可运行最小集。代码使用 Python 3.10+ 标准库，无需硬件即可跑通四大示范场景。

- 国际主站：https://github.com/OUSIF-ose
- 国内镜像：https://gitee.com/calvinusys
- 许可：代码 Apache-2.0；文档与标准文本 CC-BY-4.0

## 快速开始

```bash
cd phase1
python conformance.py          # 一致性自检
python cli.py profiles         # 查看装备性能 profile
python cli.py devices          # 查看已注册示范设备
python cli.py run              # 运行四个示范场景
python cli.py send uav-001 TAKEOFF
```

## 覆盖的开发域

| 开发域 | 本仓库落位 |
|---|---|
| D1 连接器中台内核 | `connector_hub.py` |
| D2 协议适配器族 | `adapters.py`（MAVLink / VDA5050 / ROS2 / Modbus / Simulator） |
| D3 通用指令集 | `ousif_core.py`（UNIVERSAL_VERBS / DIALECTS） |
| D4 功能池 | `function_pool.py` |
| D5 协同中心 | `connector_hub.py` + `scenarios.py` |
| D6 风险减量中台 RDP | `risk_rdp.py` |
| D7 可信安全 TISA | `security_tisa.py` |
| D8 开发者工具链 | `cli.py`、`conformance.py` |
| D9 示范场景接口 | `scenarios.py`（4 个场景） |
| D11 仿真与数字孪生 | `worldmodel_bridge.py` |
| D12 标准与一致性 | `proto/ousif_v1.proto`、`conformance.py` |

## 目录

- `ousif_core.py` — 对象模型、通用指令集、profile 注册表
- `profiles/` — 五类装备性能描述文件（UAV/UGV/机器人/机器狗/USV）
- `adapters.py` — 协议适配器
- `connector_hub.py` — 连接器中台
- `function_pool.py` — 功能池
- `risk_rdp.py` — 风险减量中台
- `security_tisa.py` — 可信安全组件
- `worldmodel_bridge.py` — 物理AI/世界模型接口
- `scenarios.py` — 示范场景接口
- `cli.py` — 开发工具链 CLI
- `conformance.py` — 一致性自检
- `proto/ousif_v1.proto` — **唯一真源**
- `docs/` — 社区说明书、开发者指南、架构说明

详细文档见 `docs/DEVELOPER_GUIDE.md` 与 `docs/COMMUNITY.md`。
