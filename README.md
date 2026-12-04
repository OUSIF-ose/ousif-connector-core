# OUSIF Console

> OUSIF 连接器中台的 React＋TypeScript 控制台，面向模拟联调、接入评审和开发者大会演示。

## 功能

- 运行总览：真实 API 指标、架构边界、最新事务。
- 场景演示：S1 城市巡防、S2 物流配送、S3 文旅服务，自动执行租约与两阶段回执。
- 设备与接入：设备画像、模拟设备注册、位置与电量回读。
- 适配器中心：版本、能力、不支持项和实际样例报文载入。
- **D1 Ultra 远遥示范**：短时会话、站立门禁、20 Hz 心跳、按下运动／松开清零、软件停止和租约释放。
- **灵犀 X2 远程导览**：点位、状态、开始／暂停／继续／停止、讲解内容 ID 和现场接管登记；无高频摇杆。
- 指令工作台：动作、载荷、事务 ID、控制租约和幂等重放。
- 事件与审计：注册、遥测、租约、受理、结果的搜索与追溯。
- 契约与共建：协议链接、证据分级和运行快照导出。

所有厂商设备与执行结果均明确标识为模拟，不代表实机兼容、生产验收或正式认证。软件停止不等于硬件急停，现场安全面和人工接管优先。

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

本次 `0.7.0-draft.1` 交付已通过生产构建、lint、0 漏洞依赖审计和 41 项真实浏览器检查；浏览器检查覆盖全部导航、场景运行、模拟注册、五类样例、D1 按下／松开／停止／释放、X2 导览完整流程、事务幂等、审计、下载与 375 px 窄屏。控制台错误、页面异常和 HTTP 4xx／5xx 均为 0。

## 部署构建

云端独立路径使用：

```bash
# Windows Git Bash 防止路径转换
MSYS_NO_PATHCONV=1 VITE_BASE=/ousif-lab/ npm run build

# Linux / macOS
VITE_BASE=/ousif-lab/ npm run build
```

生成的 `dist/` 由 `ousif-manifests/build-local.sh` 打包进容器。默认前端不保存账号或真实业务数据，运行数据由连接器服务的 SQLite／JSON 快照卷持久化。D1 与 X2 的详细部署和实机门禁见 `ousif-docs` 的两份设备指南。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。
