# OUSIF 开源社区说明书

版本 V1.0 · 2026-12-03 · 代码 Apache-2.0 / 文档 CC-BY-4.0

## 1. 社区定位

OUSIF 开源社区是围绕开放式无人系统接口标准体系（Open Unmanned Systems Interconnection Framework）建设的技术与产业共同体，愿景是构建「无人系统领域的开放连接生态」。它是物理 AI 世界体系下，面向机器人对机器人（R2R）并扩展为无人系统对无人系统（U2U）自适应协同作业的支撑体系。

OUSIF 不是运营平台，不替代设备操作系统，也不替代法定监管程序（实名登记、飞行活动申请、运行识别、责任保险等）。

## 2. 三位一体架构

- **接口标准体系**：五级对象模型（场景→功能→设备类型→设备种类→设备定义）、功能簇 C-01~C-12、安全域 SD-0~SD-3、统一消息契约 GEN-MSG/CMD/CTL。
- **连接器中台**：协议解析、指令翻译、身份注册、状态同步；解决 M 种设备 × N 个平台 = M×N 次对接的结构性成本，降为 M+N。
- **开源社区**：参考实现、开源适配器、仿真测试引擎、一致性认证服务。

架构口诀：**一体两翼三底座四体系**。依据修订版架构蓝本，一体 = OUSIF 协议体系；两翼 = 标准族 + 开源实现；三底座 = 通用指令池 + 功能池 + 协同中心；四体系 = 通用指令池体系 + 协作中心体系 + 风险减量体系 + 开源社区生态体系。本文其余治理、认证和版本日期均为历史规划，实际状态以 `ousif-docs` 最新公开记录为准。

## 3. 治理

- 理事会、技术委员会（PMC + 协议/适配器/安全/场景/仿真/风险减量六大 SIG）、运营委员会、法务合规委员会。
- 贡献者路径：使用者 → 贡献者 → 提交者（Committer）→ PMC 成员；签署 CLA 或 DCO。
- 技术决策：懒共识 + 表决双轨——提案公示 72 小时无异议即通过，重大架构变更需三分之二以上赞成。
- 双平台托管：GitHub `OUSIF-ose` 为国际主站，Gitee `ousif` 为国内镜像；采用非强制同步，分叉时保留双方历史并人工处理。

## 4. 许可与知识产权

- 代码：Apache License 2.0（商业友好、允许专利授权）。
- 文档与标准文本：CC BY 4.0。
- `.proto` 接口契约为**唯一真源**：文字标准从 proto 生成，代码从 proto 编译，每周自动校验一致性。
- 履行必要专利披露与 FRAND 承诺；OUSIF® 商标由治理主体持有，兼容性标识需认证授权。

## 5. 仓库群（15 个）

核心：ousif-connector-core · 适配器：ousif-adapter-dji / ugv / robot / usv / uav · SDK：ousif-sdk-go / python · 工具：ousif-cli / console · 标准：ousif-protocol-spec / manifests · 质量：ousif-conformance-suite / sim-bridge · 社区：ousif-docs。

## 6. 认证与版本火车

- OUSIF-CERT 分 L1 协议、L2 功能簇、L3 安全、L4 互操作四级，由 `ousif-conformance-suite` 执行，证书有效期 1 年。
- 版本火车：v1.0（2026-12，互连互操作）→ v2.0（2027，互协同）→ v3.0（2028，仿真先行与国际互操作）。Profile 发布即冻结，扩展包叠加。

## 7. 参与方式

1. 阅读本说明与 `DEVELOPER_GUIDE.md`；
2. 从 good-first-issue 或适配器模板开始；
3. 提交 PR 并通过 CI 与一致性测试；
4. 参与 SIG 周会与文码对齐。

联系：GitHub Issues / Discussions；国内镜像 Gitee Issues。
