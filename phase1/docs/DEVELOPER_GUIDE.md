# OUSIF 开发者指南（Phase 1）

## 1. 环境

- Python 3.10+，零第三方依赖（标准库）。
- 可选：protoc（用于从 `proto/ousif_v1.proto` 生成 Go/Python 绑定）。

```bash
git clone https://github.com/OUSIF-ose/ousif-connector-core.git
cd ousif-connector-core/phase1
python conformance.py
python cli.py run
```

## 2. 核心概念

- **Universal Verb**：统一指令动词，如 `MOVE.TO`、`TAKEOFF`、`INVOKE.FUNCTION`。`ousif_core.UNIVERSAL_VERBS` 定义全集。
- **Profile**：装备性能描述文件（JSON），声明能力、性能指标、限制与协议。
- **Adapter**：把 Universal Verb 翻译为厂商方言（MAVLink / VDA5050 / ROS2 / Modbus）。
- **Connector Hub**：注册、鉴权、路由、任务生命周期、证据留痕与北向 API。
- **Function Pool**：能力注册与水位（ONLINE/DEGRADED/OFFLINE），按能力/成本/风险匹配。
- **RDP**：事前预防、事中管控、事后处置的风险减量门禁。
- **TISA**：一机一证、授权与证书分离、数据分级、HMAC 签名与审计。
- **WorldModelBridge**：物理 AI / 世界模型预测接口，可替换后端。

## 3. 目录与模块

| 文件 | 职责 |
|---|---|
| `ousif_core.py` | 数据模型、通用指令集、方言映射、Profile 注册表 |
| `profiles/*.json` | 五类装备性能 profile |
| `adapters.py` | 五种协议适配器 |
| `connector_hub.py` | 连接器中台 |
| `function_pool.py` | 功能池 |
| `risk_rdp.py` | 风险减量中台 |
| `security_tisa.py` | 可信安全组件 |
| `worldmodel_bridge.py` | 世界模型桥 |
| `scenarios.py` | 四个示范场景接口 |
| `cli.py` | 开发者 CLI |
| `conformance.py` | 一致性自检 |

## 4. 新增一个适配器

1. 在 `profiles/` 增加 JSON profile，声明 `protocol` 与 `capabilities`。
2. 在 `adapters.py` 继承 `BaseAdapter`，实现 `_execute_action()`。
3. 在 `ADAPTERS` 字典注册协议名。
4. 在 `ousif_core.DIALECTS` 增加动词方言映射。
5. 运行 `python conformance.py` 与 `python cli.py run`。

## 5. 新增一个场景

继承 `BaseScenario`，设置 `scenario_id`、`description`、`required_classes`，实现 `run()`，并加入 `SCENARIOS` 列表。场景必须通过 Hub 发指令，不得直接调用适配器。

## 6. 风险与安全约定

- 紧急停止永远优先：`EMERGENCY.STOP` 绕过风险评分但强制留痕。
- `issuer=operator` 拥有全部权限；`issuer=scenario` 仅可执行白名单动词。
- 数据分级 D0–D3，越级访问由 `TISA.check_data_level()` 拦截。
- 风大、低电量会触发 RDP 阻断；世界模型预测会提供前置预警。

## 7. 命令示例

```bash
python cli.py profiles
python cli.py send uav-001 TAKEOFF
python cli.py send ugv-001 DELIVERY.PICKUP
python cli.py run s1
python cli.py audit
```

## 8. 提交规范

- Commit：`feat(scope): subject` / `fix(scope): subject` / `docs: subject`。
- PR 必须包含：变更说明、测试结果、对 `.proto` 的影响说明。
- 所有新动词必须同步更新 `UNIVERSAL_VERBS`、`DIALECTS`、`proto/ousif_v1.proto` 与文档（文码同发）。
