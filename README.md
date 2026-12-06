# OUSIF Console

> OUSIF 连接器中台的 React＋TypeScript 控制台，面向模拟联调、接入评审和开发者大会演示。

## 功能

- 运行总览：真实 API 指标、架构边界、最新事务。
- 场景演示：S1 城市巡防、S2 物流配送、S3 文旅服务、S4 马戏表演，自动执行租约与两阶段回执。
- **S4 双机协同**：灵犀 X2 指挥、D1 Ultra 表演；一键连接、模拟探查、虚拟围栏、5 组语音／姿势／动作联动及停止。
- **来源设备图片**：展示从用户提供的智元方案材料提取的 X2 与 D1 产品图，页面标注材料名称和页码；详见 `CREDITS.md`。
- 设备与接入：设备画像、模拟设备注册、位置与电量回读。
- **接入与联调六步向导**：选择九类内置设备或新建租户自定义类型，配置必选／可选参数，生成并下载 Device Profile，执行线上／离线自检、失败阻断、模拟连通、S1–S4 角色协同和证据包下载。
- **可视化调试**：逐项 PASS／FAIL／WARN、Profile 摘要、连接拓扑、实测处理耗时、新设备探测事务和既有场景任务同页呈现；Profile 和摘要不构成可信授权。
- **授权与离线协同**：逐设备签发、离线验证、撤销、恢复复核，X2／D1 离线协同策略、北向任务计划和新型号候选适配器。
- **风险与保险**：风险事件、演示评分、减量任务、模拟保单、覆盖范围预核对和报案材料；全部关联设备、操作员和证据。
- 适配器中心：版本、能力、不支持项和实际样例报文载入。
- **D1 Ultra 远遥示范**：短时会话、站立门禁、20 Hz 心跳、按下运动／松开清零、软件停止和租约释放。
- **灵犀 X2 远程导览**：点位、状态、开始／暂停／继续／停止、讲解内容 ID 和现场接管登记；无高频摇杆。
- 指令工作台：动作、载荷、事务 ID、控制租约和幂等重放。
- 事件与审计：注册、遥测、租约、受理、结果的搜索与追溯。
- 契约与共建：协议链接、证据分级和运行快照导出。

所有厂商设备与执行结果均明确标识为模拟，不代表实机兼容、生产验收或正式认证。S4 跳跃和后空翻仅为模拟编排，软件停止不等于硬件急停，现场安全面和人工接管优先。

## 本地开发

要求 Node.js 24＋。如果同级目录存在 `ousif-connector-core` 和适配器仓库，`npm run dev` 会同时启动 API、适配器和 Vite；命令行 `--host`、`--port` 参数会转发给 Vite。

```bash
npm ci
npm run dev
# http://localhost:7100/
```

也可以仅启动前端；此时页面会显示 API 连接错误，而不会伪造离线成功数据。离开“远遥示范”页面时，D1 会话会请求停止并释放；进程或网络异常仍须由服务端超时和边缘看门狗兜底。

## 质量门禁

```bash
npm run lint
npm run build
npm audit
```

本次 `0.8.0-draft.0` 保留正式品牌、CR-014 接入联调及全部既有演示，新增 CR-015 模拟授权、离线协同、北向任务计划、候选适配器，以及独立风险减量库、模拟保单范围预核对和报案材料流转。生产构建、lint 和依赖审计纳入发布门禁；本地、腾讯云和 NAS 分别执行 85 项真实浏览器检查，覆盖授权撤销、双设备离线判定、风险事件与减量证据、模拟提交及全部既有导航、S1／S4、D1 远遥、X2 导调和事务审计。各环境结果须独立回读，不以本地结果代替远端结果。模拟授权不是正式认证，模拟保险提交不代表真实受理或理赔结论。

## 部署构建

云端独立路径使用：

```bash
# Windows Git Bash 防止路径转换
MSYS_NO_PATHCONV=1 VITE_BASE=/ousif-lab/ npm run build

# Linux / macOS
VITE_BASE=/ousif-lab/ npm run build
```

生成的 `dist/` 由 `ousif-manifests/build-local.sh` 打包进容器。默认前端不保存账号或真实业务数据，运行数据由连接器服务的 SQLite／JSON 快照卷持久化。D1 与 X2 的详细部署和实机门禁见 `ousif-docs` 的两份设备指南。

许可：Apache-2.0。设备图片不因此获得独立开源许可，来源与版权见 `CREDITS.md`。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## English

> English companion for international contributors. The Chinese text above is the working source of truth; this section is maintained in sync with it.

**Scope:** OUSIF Console is the React + TypeScript console for simulated integration, admission review and developer-conference demonstrations. Version `0.8.0-draft.0` preserves official OUSIF / USYS Research branding, CR-014 onboarding and every existing demo, while adding CR-015 authorization, offline coordination, northbound planning, candidate adapters, independent risk reduction and simulated insurance workflows. The release gate runs production build, ESLint, dependency audit and 85 real-browser checks independently on local, Tencent Cloud and NAS; remote results are not inferred from local results. Simulated authorization is not formal certification, and simulated insurance submission is not live acceptance or a claim decision.

**Features:** runtime overview with real API metrics; the six-step CR-014 onboarding workflow with downloadable Profile and evidence; S1–S4 scenario demos; S4 dual-robot coordination with five linked cue groups and 18 transactions; device registration and adapter samples; D1 Ultra teleoperation with 20 Hz heartbeat; X2 low-frequency remote guidance; command idempotency and audit; simulated authorization, offline verification, revocation and online recheck; X2 / D1 offline coordination policy; northbound capability plans and inert REVIEW_REQUIRED model adapters; risk events, versioned demo assessments, mitigation, simulated policies, coverage prechecks and evidence-based claim submission. Device, operator, event and evidence IDs are visible throughout.
**Local development:** Node.js 24+. With `ousif-connector-core` and adapter repositories side by side, `npm ci && npm run dev` starts API, adapters and Vite at `http://localhost:7100/`. Quality gates: `npm run lint`, `npm run build`, `npm audit`.
**Deployment build:** `MSYS_NO_PATHCONV=1 VITE_BASE=/ousif-lab/ npm run build` on Windows Git Bash (or without the MSYS prefix on Linux/macOS); `dist/` is packaged by `ousif-manifests/build-local.sh`.
**Boundaries:** All vendor devices and results are explicitly marked simulated. Software stop is not a hardware emergency stop; site safety and human takeover take priority. Device image sources and rights are documented in `CREDITS.md`.

**Contributing:** Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/OUSIF-ose/.github/blob/main/CONTRIBUTING.md) and [ousif-docs/COMMUNITY.md](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md). Please label evidence as *implemented*, *simulated*, *pending integration* or *planned*; never present plans or simulations as certified results.

**License:** Apache-2.0.

**Mirrors:** [GitHub OUSIF-ose](https://github.com/OUSIF-ose) (international primary) | [Gitee ousif](https://gitee.com/ousif) (China mirror).
