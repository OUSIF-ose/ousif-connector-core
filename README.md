# ousif-connector-core

> OUSIF 连接器中台核心：设备接入、协议翻译、消息路由、幂等事务与控制租约。

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

## 关于 OUSIF

OUSIF（开放式无人系统接口标准体系）用适配器把厂商私有协议统一翻译为开放标准：设备一次接入、全域互联，平台一次开发、多品牌即插即用。对接成本从 M×N 套降为 M+N。

- GitHub 国际主站：https://github.com/OUSIF-ose
- Gitee 国内镜像：https://gitee.com/calvinusys
- 运行参考站点：https://152.136.39.242/ousif/ （控制台 v0.6.0）
- 交流与调研演示：http://43.136.64.97/

## 本仓库定位

| 项目 | 内容 |
|---|---|
| 层级 | 核心框架 / 连接器中台 |
| 责任 SIG | Protocol SIG / Adapter SIG |
| 许可 | Apache-2.0 |
| 成熟度 | 参考实现可运行；Go 核心与集群化仍在规划 |

## 与运行中台的对应关系

站点 `https://152.136.39.242/ousif/` 的 v0.6.0 参考实现运行于 Node.js 24 + React + SQLite WAL 单节点，已提供：

- 四种接入通道：HTTPS JSON、WebSocket JSON、MQTT 5.0 桥、Modbus TCP 只读桥
- 消息契约：`message_id` 唯一、`boot_id` + 递增 `sequence`、UTC ISO 8601 时间
- 两阶段回执：`ACCEPTED` → `SUCCEEDED` / `FAILED`；无法确认时记 `UNKNOWN` 并保留资源占用，不自动重发
- 幂等事务、控制租约代次、独占预留、任务时间窗、告警与审计
- 适配器目录当前 3 条可用通道（HTTP / WebSocket / MQTT 5.0），2 个待共建方向（DJI Cloud、Unitree）

本仓库是上述能力的开放实现基线；`phase1/` 另附零第三方依赖的 Python 示范代码，`python conformance.py` 与 `python cli.py run` 可做本地一致性自检。

## 协议口径（V1.0 草案）

- 物模型三要素：属性 / 事件 / 服务，能力可自动发现
- 能力分级 L1–L5：V1.0 实现到 L4，小设备 L1–L2 即可接入，L5 保留等级号
- 六级 Topic 七通道：遥测 / 指令 / 事件 / 请求 / 状态 / 实时遥控
- 18 位设备编码：2 位类型 + 4 位厂商 + 12 位序列，厂商 SN 作别名映射
- 已发布标准：T/SZUIA 090-2025、T/SSCIA 001-2023（第一阶段覆盖低速无人车）；V1.0 在编并内置新老标准桥接

## 成熟度与边界

当前为可运行的协议联调底座，不等于全体系认证或生产验收。mTLS/PKI、法定前置与信息域、完整 SOL/MRC、物理交接和高风险场景能力尚未实现；真实设备进场前须完成厂商适配、设备侧本地联锁与现场验证。

## 参与共建

- CLA/DCO 双轨；代码变更需单测、静态分析与安全扫描，协议变更需附 `ousif-conformance-suite` 用例。
- 开发者指南与接入工具包：https://github.com/OUSIF-ose/ousif-cli/releases/download/adapter-kit-v0.6.0/ousif-adapter-kit.zip
- 适配器目录与共建任务：https://152.136.39.242/ousif/#adapters
- GitHub/Gitee 通过 `.github/workflows/mirror-to-gitee.yml` 对齐。

## 许可

Apache-2.0。规范文档见 `ousif-protocol-spec`（CC-BY-4.0）。
