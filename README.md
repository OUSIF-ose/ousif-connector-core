# OUSIF Deployment Manifests

> OUSIF 连接器初稿的本地、腾讯轻量云和群晖 NAS 容器化部署基线。

当前版本 `0.9.0-draft.0` 提供单节点联调环境：Node.js 24＋预构建 React 控制台，包含 D1 Ultra 模拟远遥、灵犀 X2 模拟远程导览和 S4 双机马戏表演。云端与 NAS 默认使用“内存 SQL＋JSON 快照”，并在 `/healthz` 返回 `storage_mode=json-snapshot`；本地可使用 SQLite WAL。快照模式仅用于模拟联调，不提供生产级事务、并发写入或高可用保证。Kubernetes、EMQX、PostgreSQL、Sidecar 沙箱、多副本与万级压测是后续迁移目标，不属于当前已验收能力。

## 目录约定

以下仓库应位于同一父目录：

- `ousif-connector-core`
- `ousif-console`
- `ousif-adapter-dji`
- `ousif-adapter-ugv`
- `ousif-adapter-robot`
- `ousif-risk-reduction`
- `ousif-manifests`

先在开发机完成控制台的 `npm ci` 和 `npm run build`；云端／NAS 主机只需 Docker，不需要安装 Node.js。

## 构建与启动

```bash
cd ousif-manifests
bash build-local.sh
docker compose -f compose.dev.yml up -d --build
```

`build-local.sh` 复制核心、控制台、四类适配器和独立风险库的**完整 `src/`**，风险模块位于 `vendor/risk-reduction/`，包括 `index.js` 与 `insurance-platform.js`。脚本逐个执行语法检查并实际动态导入 `RiskReductionService`、`InsurancePlatformService`；缺文件或导出时停止打包。`smoke-adapters.mjs` 对**打包后的文件**逐个动态导入、检查 `live=false` 和执行健康检查。D1 文件必须包含 `agibot-d1-ultra.js`，不能只在源码目录测试而漏打包。

旧版群晖 Container Manager 可使用等价的 `/usr/local/bin/docker-compose -f compose.dev.yml up -d --build`；离线升级使用 `docker load` 后加 `--no-build`。

容器使用非 root 用户、删除全部 capabilities、启用 `no-new-privileges`，并通过 `/app/data` 持久化模拟数据。`OUSIF_ALLOW_LIVE=false` 固定为模拟环境。

## 心跳与普通请求限流

普通读写使用 `OUSIF_RATE_LIMIT`；D1 20 Hz 心跳使用独立的 `OUSIF_TELEOP_RATE_LIMIT`，当前默认 1800 次／分钟：

```dotenv
OUSIF_RATE_LIMIT=600
OUSIF_TELEOP_RATE_LIMIT=1800
```

不要把所有写请求重新统一为 600 次／分钟，否则持续远遥心跳会误触发 429。远遥会话保存在内存中，进程重启后会话失效；真实设备还必须有独立边缘看门狗，不能依赖云端定时器。

## 端口与代理

默认 `OUSIF_BIND_HOST=127.0.0.1`、`OUSIF_BIND_PORT=18080`，仅允许宿主机 Nginx 回环代理。腾讯云在现有站点 server 块中引用 `nginx/ousif-lab.conf.example` 的 location 内容，公开入口为 `/ousif-lab/`，不覆盖原首页。

NAS 局域网调试可在 `.env` 设置：

```dotenv
OUSIF_BIND_HOST=0.0.0.0
OUSIF_BIND_PORT=18080
OUSIF_TELEOP_RATE_LIMIT=1800
```

随后通过现有局域网入口访问。仅在可信局域网开放；公网暴露必须另行配置 TLS、访问控制和安全评审。

`OUSIF_API_KEY` 可用于保护北向 API；若启用，调用方需发送 `X-API-Key`。当前公开页面未内置账号系统，因此云端公开模拟入口不应放置任何敏感或真实设备数据。

## 验证与回滚

```bash
curl --fail http://127.0.0.1:18080/healthz
curl --fail http://127.0.0.1:18080/connector/v1/demo/system
curl --fail http://127.0.0.1:18080/connector/v1/demo/adapters
curl --fail http://127.0.0.1:18080/connector/v1/demo/onboarding/catalog
curl --fail http://127.0.0.1:18080/connector/v1/demo/insurance/platform/catalog
curl --fail http://127.0.0.1:18080/connector/v1/demo/insurance/platform/bootstrap
```

确认版本为 `0.9.0-draft.0`，`agibot-d1-ultra` 和 `agibot-aimrt` 均已加载且 `live=false`，接入目录包含九类设备与 Profile 版本。保险目录应显示风险模块 `0.2.0-draft.0`、16 个集合、12 类导入资源和无真实保险连接；bootstrap 一次返回完整工作区。在控制台实际执行保险中台机构→资产→检测→风险联动→维保→服务→模拟保险材料链，以及既有“接入与联调”六步、D1 建会话／站立／停止／释放和 X2 导览流程，再检查审计、单机档案和重启后回读。

升级前备份 `/app/data` 对应卷和现有 Nginx 配置。新版本先在独立端口 18081 预检、通过健康检查，再切换代理；回滚时恢复上一镜像 `ousif-connector:0.8.0-draft.0` 与配置。不得用强制推送、未验证镜像或开发机测试数据库覆盖另一环境。

## 设备专项指南

- `ousif-docs/DEVICE_PROFILE_ONBOARDING.md`：CR-014 通用 Profile、设备自检、动态参数、可视化联调和实机六环节。
- `ousif-docs/D1_ULTRA_TELEOP_DEPLOYMENT.md`：HighLevel 边界、心跳、云端／NAS、实机门禁和恢复。
- `ousif-docs/X2_REMOTE_GUIDE_DEPLOYMENT.md`：低频 RPC、导览／讲解、云端／NAS、接管和回滚。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
