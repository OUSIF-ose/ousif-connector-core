# OUSIF Console

> OUSIF 连接器中台的 React＋TypeScript 控制台，面向模拟联调、接入评审和开发者大会演示。

## 功能

- 运行总览：真实 API 指标、架构边界、最新事务。
- 场景演示：S1 城市巡防、S2 物流配送、S3 文旅服务、S4 马戏表演，自动执行租约与两阶段回执。
- **S4 双机协同**：灵犀 X2 指挥、D1 Ultra 表演；一键连接、模拟探查、虚拟围栏、5 组语音／姿势／动作联动及停止。
- **来源设备图片**：展示从用户提供的智元方案材料提取的 X2 与 D1 产品图，页面标注材料名称和页码；详见 `CREDITS.md`。
- 设备与接入：设备画像、模拟设备注册、位置与电量回读。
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

本次 `0.7.0-draft.4` 在正式 OUSIF 字标、六边形 O favicon、中安院组合标志和全站版权页脚基础上，新增首页 OUSIF × USYS Research 联合品牌区、USYS 三色节点及四项不同颜色的实时统计数字。联合品牌区链接公开品牌指南，英文标题使用可读深色，375 px 窄屏无整页横向滚动。本地已通过生产构建、lint 和 0 漏洞依赖审计；本地、腾讯云和 NAS 各通过 53 项真实浏览器检查，覆盖全部导航、S1／S4 总览执行、模拟注册、五类样例、S4 图片／连接／围栏／18 项事务／5 组 cue、D1 按下／松开／停止／延迟心跳释放、X2 导览完整流程与模拟终态、事务幂等、审计、下载和品牌资源。三地控制台错误、页面异常和 HTTP 4xx／5xx 均为 0。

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

**Scope:** OUSIF Console: React + TypeScript control console for the connector platform, used for simulated integration testing, integration review and demos. Version `0.7.0-draft.4` adds a homepage OUSIF × USYS Research joint-brand lockup, three USYS signal colors and four independently colored live-metric values to the official OUSIF wordmark, hexagonal-O favicon, bilingual Institute signature and global copyright footer. The lockup links to `ousif-docs/BRAND.md`, uses a legible dark title and fits a 375 px viewport. Local, Tencent Cloud and NAS deployments each pass the 53-check real-browser gate with zero console, page or HTTP errors. Brand-asset provenance and licensing boundaries are documented in `CREDITS.md` and `ousif-docs/BRAND.md`.

**Features:** runtime overview with real API metrics; S1–S4 scenario demos; S4 dual-robot coordination (X2 conductor, D1 performer, simulated exploration, virtual fence, five cue groups, 18 transactions); device profiles and simulated registration; adapter center; D1 Ultra teleoperation demo (20 Hz heartbeat, press-to-move / release-to-zero, software stop); X2 low-frequency remote guidance; command workbench; event and audit search; contract and snapshot export.
**Local development:** Node.js 24+. With `ousif-connector-core` and adapter repositories side by side, `npm ci && npm run dev` starts API, adapters and Vite at `http://localhost:7100/`. Quality gates: `npm run lint`, `npm run build`, `npm audit`.
**Deployment build:** `MSYS_NO_PATHCONV=1 VITE_BASE=/ousif-lab/ npm run build` on Windows Git Bash (or without the MSYS prefix on Linux/macOS); `dist/` is packaged by `ousif-manifests/build-local.sh`.
**Boundaries:** All vendor devices and results are explicitly marked simulated. Software stop is not a hardware emergency stop; site safety and human takeover take priority. Device image sources and rights are documented in `CREDITS.md`.

**Contributing:** Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/OUSIF-ose/.github/blob/main/CONTRIBUTING.md) and [ousif-docs/COMMUNITY.md](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md). Please label evidence as *implemented*, *simulated*, *pending integration* or *planned*; never present plans or simulations as certified results.

**License:** Apache-2.0.

**Mirrors:** [GitHub OUSIF-ose](https://github.com/OUSIF-ose) (international primary) | [Gitee ousif](https://gitee.com/ousif) (China mirror).
