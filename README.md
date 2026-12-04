# OUSIF Console

> OUSIF 连接器中台的 React＋TypeScript 控制台，面向模拟联调、接入评审和开发者大会演示。

## 功能

- 运行总览：真实 API 指标、架构边界、最新事务。
- 场景演示：S1 城市巡防、S2 物流配送、S3 文旅服务，自动执行租约与两阶段回执。
- 设备与接入：设备画像、模拟设备注册、位置与电量回读。
- 适配器中心：版本、能力、不支持项和实际样例报文载入。
- 指令工作台：动作、载荷、事务 ID、控制租约和幂等重放。
- 事件与审计：注册、遥测、租约、受理、结果的搜索与追溯。
- 契约与共建：协议链接、证据分级和运行快照导出。

所有厂商设备与执行结果均明确标识为模拟，不代表实机兼容、生产验收或正式认证。

## 本地开发

要求 Node.js 24＋。如果同级目录存在 `ousif-connector-core` 和三个适配器仓库，`npm run dev` 会同时启动 API、适配器和 Vite；命令行 `--host`、`--port` 参数会转发给 Vite。

```bash
npm ci
npm run dev
# http://localhost:7100/
```

也可以仅启动前端；此时页面会显示 API 连接错误，而不会伪造离线成功数据。

## 质量门禁

```bash
npm run lint
npm run build
npm audit
```

本次交付已通过生产构建、lint、0 漏洞依赖审计和 21 项真实浏览器检查；浏览器检查覆盖全部导航、场景运行、模拟注册、四类样例、事务幂等、审计、下载与 375px 窄屏。

## 部署构建

云端独立路径使用：

```bash
# Windows Git Bash 防止路径转换
MSYS_NO_PATHCONV=1 VITE_BASE=/ousif-lab/ npm run build

# Linux / macOS
VITE_BASE=/ousif-lab/ npm run build
```

生成的 `dist/` 由 `ousif-manifests/build-local.sh` 打包进容器。默认前端不保存账号或真实业务数据，运行数据由连接器服务的 SQLite 卷持久化。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。
