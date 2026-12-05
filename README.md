# OUSIF Connector Core

> 开放式无人系统接口标准体系的可执行连接器初稿：统一契约、设备注册、遥测、适配器、控制租约、幂等事务、受控远遥会话与审计。

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

## 当前版本

`0.7.0-draft.2` 是可运行的工程初稿，不是正式标准发布或生产认证版本。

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
| mTLS/PKI、Sidecar 沙箱、EMQX 集群、万级压测 | 尚未实现，不在本版本声明范围内 |

## 快速验证

要求 Node.js 24 或更高版本，无第三方运行依赖。

```bash
npm test          # 37 项核心、远遥、S4 协同、负向、快照恢复与示例端到端测试
npm start         # 默认 8080，仅内置通用模拟器
curl http://localhost:8080/healthz
```

核心仓库可通过 `OUSIF_ADAPTER_PATHS` 加载相邻适配器仓库。更简单的完整开发入口是在同级目录放置 `ousif-console`、`ousif-adapter-dji`、`ousif-adapter-ugv`、`ousif-adapter-robot`，然后运行：

```bash
cd ../ousif-console
npm ci
npm run dev
```

该命令启动核心 API 和适配器，并在 `http://localhost:7100/` 提供控制台。控制台包含场景运行、设备注册、样例报文、D1 远遥、X2 远程导览、事务重放、审计搜索和快照导出。

## API 与契约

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
- `src/store.js`：SQLite／JSON 快照、设备、遥测、事务、租约和审计。
- `src/adapters.js`：适配器 SPI、动态加载和通用模拟器。
- `src/teleop.js`：内存远遥会话、心跳续租、动作审计和超时扫尾。
- `src/service.js`：授权边界、幂等、租约、两阶段事务和场景编排。
- `src/server.js`：HTTP API、安全头、普通请求与远遥心跳分桶限流和静态控制台托管。
- `test/conformance.test.js`：核心测试与真实缺陷回归。
- `test/teleop.test.js`：远遥门禁、序列、限速、停止、超时和审计测试。
- `test/examples.test.js`：D1／X2 示例客户端通过真实 HTTP API 的端到端测试。
- `test/snapshot.test.js`：快照恢复、损坏快照拒绝与重启持久化。
- `phase1/`：早期零依赖 Python 模拟器，保留作历史对照；其中的 D0–D3、COMPLETED 等旧口径不是新版契约基线。

## 安全与证据

默认 `OUSIF_ALLOW_LIVE=false`，真实设备注册和真实远遥均被拒绝。`simulation=true` 只表示模拟链运行，不代表厂商兼容。厂商服务受理、模拟执行和真机终态分别记录。公开部署还应设置 `OUSIF_API_KEY`、TLS 和适当访问控制；生产环境需另行完成安全评审与现场验证。

D1 远遥会话只保存在内存中，心跳不写审计；创建、离散动作、软件停止、超时和释放写审计。普通写请求使用 `OUSIF_RATE_LIMIT`，20 Hz 心跳使用独立的 `OUSIF_TELEOP_RATE_LIMIT`（默认 1800 次／分钟）。远遥接口不是硬件急停，实机部署必须有本体侧独立看门狗与现场接管。

`OUSIF_STORAGE_MODE=json-snapshot` 用于文件级 SQLite 不可用时的模拟联调，并在 `/healthz` 公开 `storage_mode`。JSON 快照不是生产数据库，不提供多副本一致性、容灾或高并发事务保证；生产版本应切换到经过验证的正式存储。

## 部署

Docker 和双环境清单见 [`ousif-manifests`](https://github.com/OUSIF-ose/ousif-manifests)。D1 与 X2 部署门禁见 `ousif-docs` 中两份设备部署指南。GitHub 主站为 [OUSIF-ose](https://github.com/OUSIF-ose)，Gitee 国内镜像为 [ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## English

> English companion for international contributors. The Chinese text above is the working source of truth; this section is maintained in sync with it.

**Scope:** Executable OUSIF connector, version 0.7.0-draft.2 (engineering draft, not a released standard or certified production build).

**What it does:** Node.js 24 + SQLite (or explicit JSON snapshot) single-node service implementing a unified envelope, device registry, telemetry with `message_id` de-duplication, control leases with generation checks, idempotent two-phase transactions with `ACCEPTED`/`SUCCEEDED`/`FAILED`/`UNKNOWN`, in-memory teleoperation sessions with 20 Hz heartbeat, audit trail, and S1–S4 simulation scenarios including D1/X2 dual-robot coordination.
**Quick start:** `npm test` (37 tests), `npm start` (port 8080), `curl http://localhost:8080/healthz`. For the full stack, place the console and adapter repositories side by side and run `npm ci && npm run dev` in `ousif-console`.
**API:** REST endpoints under `/connector/v1/{tenant}/...` for devices, telemetry, adapters, tasks, leases, teleop sessions, audit and scenario runs. Machine-readable contracts live in `ousif-protocol-spec` (`openapi.yaml`, `asyncapi.yaml`, protobuf).
**Boundaries:** `OUSIF_ALLOW_LIVE=false` by default; JSON snapshots are for simulation only. mTLS/PKI, sidecar sandbox, EMQX cluster and 10k-device load tests are not implemented in this draft.

**Contributing:** Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/OUSIF-ose/.github/blob/main/CONTRIBUTING.md) and [ousif-docs/COMMUNITY.md](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md). Please label evidence as *implemented*, *simulated*, *pending integration* or *planned*; never present plans or simulations as certified results.

**License:** Apache-2.0.

**Mirrors:** [GitHub OUSIF-ose](https://github.com/OUSIF-ose) (international primary) | [Gitee ousif](https://gitee.com/ousif) (China mirror).
