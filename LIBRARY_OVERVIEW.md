# OUSIF 调用库简介（Phase 1）

> 面向全空间无人系统的「一次接入、统一调用」Python 参考库 · 2026-12-03
> 参考实现：[`phase1/`](phase1/README.md) · [完整开发者指南](https://github.com/OUSIF-ose/ousif-docs/blob/main/DEVELOPER_GUIDE.md)

## 一句话说明

调用库把无人机、无人车、具身机器人、机器狗、无人艇的差异收敛为一套 **Universal Verb + Profile + Connector Hub** 接口：应用只发统一指令，库负责协议翻译、鉴权、风险门禁、能力匹配、世界模型预演与证据留痕。

**适用对象**：集成方应用开发者、适配器开发者、仿真/一致性测试工程师。第一期是**可运行的参考实现**（内存态、Simulator 后端），不是生产级中间件。

## 能做什么

| 能力 | 对应模块 | 说明 |
|---|---|---|
| 设备注册与管理 | `connector_hub.py` | 按 profile 建适配器、签发一机一证、维护健康状态 |
| 统一指令调用 | `ousif_core.py` | 25 个 Universal Verb，映射到 MAVLink / VDA 5050 / ROS 2 / Modbus 方言 |
| 权限与安全 | `security_tisa.py` | 授权与证书分离、D0–D3 数据分级、HMAC 签名、审计事件 |
| 风险减量 | `risk_rdp.py` | 事前预防（高风险动词/大风/低电量）、事中管控、事后处置；紧急停止永远优先 |
| 功能池 | `function_pool.py` | 能力注册、ONLINE/DEGRADED/OFFLINE 水位、按类别与标签匹配调用 |
| 物理 AI / 世界模型 | `worldmodel_bridge.py` | `predict(action, horizon_s)` 返回置信度、预警与帧序列，后端可替换 |
| 示范场景 | `scenarios.py` | S1 城市巡逻 / S2 物流配送 / S3 文旅商超 / S4 应急救援 |
| 工具链 | `cli.py`、`conformance.py` | profiles / devices / run / send / audit；11 项一致性自检 |

## 获取与运行

```bash
git clone https://github.com/OUSIF-ose/ousif-connector-core.git
cd ousif-connector-core/phase1

python conformance.py      # 一致性自检：11/11 PASS
python cli.py profiles     # 查看 5 类装备 profile
python cli.py devices      # 查看示范设备
python cli.py run          # 运行 4 个示范场景（5 台设备 / 28 条审计事件）
python cli.py send uav-001 TAKEOFF
python cli.py audit
```

环境要求：**Python 3.10+，零第三方依赖**（仅标准库）。可选 `protoc` 用于从 `.proto` 生成语言绑定。

## 最小调用示例

```python
from pathlib import Path
from cli import build_hub
from ousif_core import Command, Device, DeviceClass, new_id

hub = build_hub(Path("phase1"))  # 在仓库根目录运行；若已 cd phase1，改为 Path(".")
# 已注册 5 台示范设备

# 1. 按 profile 注册自有设备（能力由 profile 声明）
hub.register(Device("my-uav-01", "我的巡查机", DeviceClass.UAV, "uav-dji-m30"))

# 2. 发统一指令——无需关心底层是 MAVLink 还是 ROS 2
res = hub.emit(Command(new_id("cmd"), "TAKEOFF", "my-uav-01",
                       issuer="operator"))
print(res.to_dict())          # state / accepted / message / evidence_id

# 3. 状态、能力调用、审计
print(hub.status("my-uav-01"))
print(hub.invoke_function("fn.sense.scan", target="my-uav-01"))
print(hub.audit_log()[-1])
```

**调用链**：`应用 → Hub.emit → TISA.authorize → RDP.evaluate → Adapter.execute → Event 审计`。任何指令都要过授权与风险门禁；`EMERGENCY.STOP` 绕过评分但强制留痕。

## 常用统一动词

`SESSION.HELLO` · `STATUS.GET` · `MOVE.TO` · `TAKEOFF` · `LAND` · `RTL` · `PATROL.START` · `DELIVERY.PICKUP` · `DELIVERY.DROPOFF` · `CAPTURE.IMAGE` · `SENSE.SCAN` · `INVOKE.FUNCTION` · `WORLD.UPDATE` · `EMERGENCY.STOP`

完整全集见 `ousif_core.UNIVERSAL_VERBS`；**新增动词必须同步更新动词表、方言映射、`.proto` 契约与文档**（文码同发）。

## 接口契约与唯一真源

- `.proto` 契约：[`ousif-protocol-spec/ousif/v1/ousif_v1.proto`](https://github.com/OUSIF-ose/ousif-protocol-spec/blob/main/ousif/v1/ousif_v1.proto)，含有枚举、消息与 `ConnectorHubService`。
- Python 侧 `ousif_core.py` 是可运行绑定，语义以 proto 为准。
- 装备 profile 为 JSON，声明 `capabilities / performance / limits / protocol`，放在 `phase1/profiles/`。

## 验证结果（第一期）

- `python conformance.py`：**11/11 PASS，0 failure**。
- `python examples/run_demo.py`：5 台设备注册、4 个场景全部 success、28 条审计事件。
- 四个场景均通过 Hub 发指令，不直接调用适配器，保证链路可审计。

## 边界与 Roadmap

- 当前为**内存态参考实现**，适配器多为 Simulator / 规则模拟；生产部署需接入真实设备 SDK、持久化与消息队列。
- 不替代设备操作系统，不替代实名登记、飞行活动申请、运行识别、责任保险等法定监管程序。
- 国内镜像（Gitee `calvinusys`）尚未同步：需配置组织 Secret `GITEE_TOKEN` 并将镜像仓库改为公开。
- 后续：v1.0（2026-12，互连互操作）→ v2.0（2027，互协同）→ v3.0（2028，仿真先行与国际互操作）。

## 相关链接

- [社区简介](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY_OVERVIEW.md) · [社区说明书](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md) · [开发者指南](https://github.com/OUSIF-ose/ousif-docs/blob/main/DEVELOPER_GUIDE.md)
- [参考实现目录](phase1/README.md)
- [协议规范](https://github.com/OUSIF-ose/ousif-protocol-spec) · [一致性测试套件](https://github.com/OUSIF-ose/ousif-conformance-suite)
- 许可：代码 Apache-2.0；文档与标准文本 CC-BY-4.0

<!-- OUSIF-ENGLISH-SECTION -->
## English

> English companion for international contributors. The Chinese text above is the working source of truth; this section is maintained in sync with it.

**Scope:** Overview of the OUSIF calling libraries (Phase 1): reference clients and their non-production boundary.

**Purpose:** the Phase 1 libraries show how clients call the connector through the common envelope, device identity, telemetry, command receipts, leases and audit interfaces.
**Reference code:** zero-dependency Python examples under `ousif-connector-core/phase1`; run `python conformance.py` and `python cli.py run` for a local self-check.
**Contract:** telemetry fields `message_id`, `boot_id`, increasing `sequence`, UTC ISO 8601; commands use `ACCEPTED` plus explicit terminal states and lease generations.
**Boundary:** these libraries are reference/demo code; production SDKs, authentication hardening and cluster deployment are separate deliverables with their own evidence.

**Contributing:** Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/OUSIF-ose/.github/blob/main/CONTRIBUTING.md) and [ousif-docs/COMMUNITY.md](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md). Please label evidence as *implemented*, *simulated*, *pending integration* or *planned*; never present plans or simulations as certified results.

**License:** Apache-2.0.

**Mirrors:** [GitHub OUSIF-ose](https://github.com/OUSIF-ose) (international primary) | [Gitee ousif](https://gitee.com/ousif) (China mirror).
