# OUSIF Connector Core

> 开放式无人系统接口标准体系的可执行连接器初稿：统一契约、设备注册、遥测、适配器、控制租约、幂等事务、受控远遥会话与审计。

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](../../LICENSE)

## 当前版本

`0.10.0` 是可运行的参考实现，不是正式标准发布或生产认证版本。

| 能力 | 当前状态 |
|---|---|
| Node.js 24＋SQLite／显式 JSON 快照单节点服务 | 已实现；快照模式仅用于模拟联调 |
| 统一信封字段与时间／过期校验 | 已实现 |
| 遥测 `message_id` 去重 | 已实现 |
| 控制租约、持久化代次与旧租约拒绝 | 已实现 |
| `ACCEPTED` 与终态分离、`UNKNOWN` 对账 | 已实现 |
| D1 内存远遥会话、20 Hz 心跳、严格递增序列、超时零速度 | 模拟实现；进程重启使会话失效 |
| 灵犀 X2 导览开始／暂停／继续／停止与讲解调度 | 低频任务接口与模拟适配器 |
| 模拟场景 S1／S2／S3 与完整审计 | 已实现 |
| S4 马戏表演：X2 指挥、D1 表演、虚拟围栏与 5 组联动 cue | 模拟实现；18 项事务，跳跃／后空翻不声明实机能力 |
| DJI、配送工作流、智元 D1／X2 边界 | 模拟适配器与接口样例 |
| 真机只读接入：登记、状态上报、在线判断、拒绝指令并审计 | 已实现，适用于任何厂商；写好读取程序的有智元 D1 Ultra 和灵犀 X2，尚未在真实机器人上运行 |
| mTLS/PKI、Sidecar 沙箱、EMQX 集群、万级压测 | 尚未实现，不在本版本声明范围内 |

## 蓝本目标架构对照

修订版蓝本将连接器中台定义为 OUSIF 协议体系的可执行载体，而不是“一体”本身。目标架构包括：

- 四层工程架构：协议适配、数据映射、指令中间层、服务接口；三底座为通用指令池、功能池、协同中心。
- 三平面：业务编排面、设备控制面、独立安全面；中心云、区域节点、边缘节点三级部署支持断网自治和恢复对账。
- 功能簇由命令、属性、事件构成；能力 Level 1–3、数据保护 L0–L3、一致性认证 L1–L4 分开声明。
- 南向目标 Topic 为 `ousif/{tenant_id}/{device_type}/{device_id}/{message_type}/{direction}`，协议版本由 `spec_version` 表达；既有 `ousif/v1/{tenant_id}/{device_id}/{channel}/{direction}` 仅作显式迁移输入，控制消息不双写。
- 18 位“2＋4＋12”编码是待标准会议共识的候选内部主键，不替代法定产品识别码、实名登记号或厂商 SN。

蓝本 v1.0 的 Go 核心、8 款内置适配器、万级并发、99.9% 可用性和相关 P99 指标仍是目标，不是本 `0.10.0` 的验收结果。D1／X2／S4 是已确认的模拟工程增强；S4 不替代蓝本 S3-01 编队表演标准场景。完整对照见 `ousif-docs/BLUEPRINT_ALIGNMENT_2026-12-05.md`。

CR-012 评审包已提供版本化映射、5 份完整报文、23 个规范场景和无 I/O 参考映射器。`src/topic-migration.js` 只生成只读或控制预演结果，禁止发布和双写，不改变当前在线路由。详见 `ousif-docs/CR-012_TOPIC_MIGRATION.md`。

## CR-014 通用设备 Profile 与接入联调

- `src/device-profile.js` 提供 UAV、UGV、ROBOT_DOG、ROBOT、SERVICE_ROBOT、USV、UUV、INDOOR_ROBOT、INFRA 九类目录、动态参数校验、Profile 生成和 SHA-256 内容摘要；推荐设备路径为 `/etc/ousif/device-profile.json`。
- `src/onboarding.js` 提供租户自定义类型、Profile 会话、线上／离线自检、失败阻断、模拟适配器连通和 S1–S4 角色协同证据。Profile 和摘要不是签名或授权，真实可信状态不由设备自填；公开模拟实现固定标记 `SIMULATED_UNTRUSTED`。
- 新增 `GET /onboarding/catalog`、`POST /onboarding/device-types`、`GET|POST /onboarding/sessions` 及会话下的 `self-check`、`connectivity`、`scenario-check`；均位于 `/connector/v1/{tenant}/` 前缀下。
- 自定义类型仅绑定通用模拟适配器，拒绝 password、token、secret、private key 等凭据字段；类型和接入会话可在 SQLite／JSON 快照中恢复。
- 标准字段、Schema 和完整实机流程见 `ousif-docs/DEVICE_PROFILE_ONBOARDING.md`；`test/onboarding.test.js` 新增 9 项测试。

## CR-015 授权、离线协同与风险减量

- `src/authorization.js` 实现 `SIMULATED_AUTHORIZATION`，绑定设备、操作员、Profile 摘要、动作白名单、在线锚点、离线窗口、时钟误差、撤销缓存和启动周期 nonce。拒绝离线过期、Profile 改变、撤销、重放和角色越权；恢复联网必须复核。
- 未适配设备使用 `CONNECTOR_RELAY`，不得通过客户端参数获得离线资格。`POST /northbound/tasks` 只生成能力计划，`execution_granted=false`；新型号仅生成 `REVIEW_REQUIRED` 候选适配器，连接与控制保持禁用。
- `GET|POST /authorizations`、`POST /authorizations/{id}/verify`、`revoke`、`GET|POST /coordination-domains`、`POST /coordination-domains/{id}/execute` 和 `GET|POST /model-adapters` 提供完整模拟链路。
- 独立风险库 `packages/risk-reduction`（`@ousif/risk-reduction`）通过 `src/risk-runtime.js` 加载。`risk/events`、`risk/mitigations`、`insurance/policies`、`coverage/check` 和 `insurance/claims` 绑定事件、设备、操作员及证据；保险方固定为 `SIM-INSURER-01`，不产生真实受理或理赔结论。
- 标准候选见 `ousif-docs/AUTHORIZATION_RISK_REDUCTION.md`。OpenAPI 已补充全部路径；JSON 快照包含授权、协同、风险及防重放记录，旧快照缺失新表时按空表恢复。

## 保险中台与全生命周期数据库

本能力使用独立风险减量与保险模块 `0.2.0-draft.0`。

- `src/insurance-store.js` 建立 16 张租户隔离的规范化投影表，覆盖机构、主机厂型号、整机、零部件型号／实例、操作者、资质、运行、检测、维保、装拆、服务计划、保险产品、合作、导入和风险联动。
- `src/risk-runtime.js` 同时加载 `RiskReductionService` 与 `InsurancePlatformService`；通过 npm workspaces 解析 `@ousif/risk-reduction`，开发和镜像使用同一份代码，`OUSIF_RISK_MODULE` 可指定其他副本。权威 JSON 记录和 SQL 投影同事务更新，恢复快照后重建投影。
- `src/server.js` 新增 23 个保险平台路径、37 个操作及 `/insurance/platform/bootstrap` 聚合读取。请求字段和必填项由 `ousif-protocol-spec/schemas/insurance-platform.schema.json` 定义，OpenAPI 总计 65 个路径、89 个操作并与实际路由自动比对。
- 检测异常可复用既有 RiskEvent、`OUSIF-DEMO-RISK@1.0.0` 演示评分和 Mitigation；同一检测重复联动返回既有记录。无真实保险连接、无自动费率／承保／赔付决定，亦不自动控机。
- CSV 支持 12 类资源，每批 1–500 行，先预览再写入同一内容，明确返回 `COMPLETED／PARTIAL／FAILED`。角色操作和标准工作稿见 `ousif-docs/INSURANCE_PARTICIPANT_GUIDE.md` 与 `ousif-docs/standards/insurance/`。

## 快速验证

要求 Node.js 24 或更高版本，无第三方运行依赖。以下命令都在仓库根目录执行；`npm install` 只建立 npm workspaces 链接，让核心找到 `packages/risk-reduction` 中的独立风险库。

```bash
npm install       # 建立工作区链接
npm test          # 核心、独立风险库、三个适配器和边缘代理的测试，含正向与负向路径
npm start         # 默认 8080，仅内置通用模拟器
curl http://localhost:8080/healthz
```

只测核心可用 `npm test --workspace @ousif/connector-core`，同一命令也会检查本中英文 README。核心通过 `OUSIF_ADAPTER_PATHS` 加载 `adapters/` 下的适配器。完整开发入口：

```bash
npm run console:install
npm run console:dev
```

该命令启动核心 API 和适配器，并在 `http://localhost:7100/` 提供控制台。控制台包含场景运行、设备注册、样例报文、D1 远遥、X2 远程导览、事务重放、审计搜索和快照导出。

## API 与契约

接口以 `ousif-protocol-spec` 为准。`package.json` 的 `ousif.specVersion` 声明本实现对应的规范版本，并按同名 tag 固定依赖规范；`npm test` 会核对规范版本、OpenAPI 中的每个操作与本服务的路由一一对应，并用规范中的 CR-012 映射、报文和场景检查参考映射。规范仓库不读取本仓库的代码。

- `GET /healthz`
- `GET|POST /connector/v1/{tenant}/devices`
- `POST /connector/v1/{tenant}/telemetry`
- `GET /connector/v1/{tenant}/adapters`
- `POST /connector/v1/{tenant}/adapters/{adapter}/ingest`
- `GET|POST /connector/v1/{tenant}/tasks`
- `POST /connector/v1/{tenant}/tasks/{transaction}/results`
- `POST /connector/v1/{tenant}/leases`
- `DELETE /connector/v1/{tenant}/leases/{lease}`
- `POST /connector/v1/{tenant}/teleop/sessions`
- `POST /connector/v1/{tenant}/teleop/sessions/{session}/heartbeat`
- `POST /connector/v1/{tenant}/teleop/sessions/{session}/action`
- `POST /connector/v1/{tenant}/teleop/sessions/{session}/stop`
- `DELETE /connector/v1/{tenant}/teleop/sessions/{session}`
- `GET /connector/v1/{tenant}/audit`
- `POST /connector/v1/{tenant}/scenarios/{S1|S2|S3|S4}/run`

机器可读定义见 [`ousif-protocol-spec/openapi.yaml`](https://github.com/OUSIF-ose/ousif-protocol-spec/blob/main/openapi.yaml)、`asyncapi.yaml` 和 `ousif/v1/ousif_v1.proto`。

## 目录

- `src/contract.js`：信封、枚举、规范化摘要和校验。
- `src/store.js`：SQLite／JSON 快照、设备、遥测、事务、租约、权威领域记录和审计。
- `src/insurance-store.js`：16 张保险平台规范化投影表、主外键、索引、计数与恢复重建。
- `test/insurance-platform.test.js`：保险领域写入、投影、跨租户、导入、检测联动和持久化恢复测试。
- `src/adapters.js`：适配器 SPI、动态加载和通用模拟器。
- `src/teleop.js`：内存远遥会话、心跳续租、动作审计和超时扫尾。
- `src/circus.js`：X2／D1 模拟连接、虚拟作业围栏和马戏表演 cue 编排。
- `src/service.js`：授权边界、幂等、租约、两阶段事务和场景编排。
- `src/server.js`：HTTP API、安全头、普通请求与远遥心跳分桶限流和静态控制台托管。
- `src/topic-migration.js`：CR-012 历史 Topic 解析、注册校验、只读／控制预演映射和审计摘要；不执行 I/O。
- `scripts/check-bilingual.mjs`：本中英文 README 的双向链接、标识符和安全语义检查。
- `test/conformance.test.js`：核心测试与真实缺陷回归。
- `test/topic-migration.test.js`：22 项 CR-012 正向、负向、确定性和发布拒绝测试。
- `test/teleop.test.js`：远遥门禁、序列、限速、停止、超时和审计测试。
- `test/circus.test.js`：模拟连接、围栏前置和 cue 顺序测试。
- `test/examples.test.js`：D1／X2 示例客户端通过真实 HTTP API 的端到端测试。
- `test/snapshot.test.js`：快照恢复、损坏快照拒绝与重启持久化。
- `test/read-only-devices.test.js`：真实设备的登记、在线判断和指令拒绝。
- `phase1/`：早期零依赖 Python 模拟器，保留作历史对照；其中的 D0–D3、COMPLETED 等旧口径不是新版契约基线。

## 安全与证据

默认 `OUSIF_ALLOW_LIVE=false`，真实设备注册和真实远遥均被拒绝。设为 `true` 时必须同时设置 `OUSIF_API_KEY`，否则服务不启动；此时可以登记真实设备（`simulation=false`），但只读：

- 门禁状态固定为 `TECH_IDENTIFIED`，不能由登记方声明为可作业；`device_id` 不能在真实设备与模拟设备之间切换。
- 对真实设备下发指令或申请控制租约一律拒绝并写审计，返回 `LIVE_CONTROL_UNAVAILABLE`，`safety.stop` 也不例外；远遥会话返回 `LIVE_TELEOP_DISABLED`。需要停止时由现场人员操作。
- 只有持续收到状态的设备显示在线；超过 `OUSIF_LIVE_OFFLINE_AFTER_MS`（默认 15000 毫秒）没有新状态即显示离线。

`simulation=true` 只表示模拟链运行，不代表厂商兼容。厂商服务受理、模拟执行和真机终态分别记录。公开部署还应设置 `OUSIF_API_KEY`、TLS 和适当访问控制；生产环境需另行完成安全评审与现场验证。

D1 远遥会话只保存在内存中，心跳不写审计；创建、离散动作、软件停止、超时和释放写审计。普通写请求使用 `OUSIF_RATE_LIMIT`，20 Hz 心跳使用独立的 `OUSIF_TELEOP_RATE_LIMIT`（默认 1800 次／分钟）。远遥接口不是硬件急停，实机部署必须有本体侧独立看门狗与现场接管。

`OUSIF_STORAGE_MODE=json-snapshot` 用于文件级 SQLite 不可用时的模拟联调，并在 `/healthz` 公开 `storage_mode`。JSON 快照不是生产数据库，不提供多副本一致性、容灾或高并发事务保证；生产版本应切换到经过验证的正式存储。

## 部署

Docker 镜像由仓库根目录的 `Dockerfile` 构建，双环境清单见 [`deploy/`](../../deploy/README.md)。接入真机见 `ousif-docs/devices/` 的设备接入手册。GitHub 主站为 [OUSIF-ose](https://github.com/OUSIF-ose)，Gitee 国内镜像为 [ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
