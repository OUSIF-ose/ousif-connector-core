# OUSIF Deployment Manifests

> OUSIF 连接器初稿的本地、腾讯轻量云和群晖 NAS 容器化部署基线。

当前版本 `0.10.0` 提供单节点联调环境：Node.js 24＋预构建 React 控制台，包含 D1 Ultra 模拟远遥、灵犀 X2 模拟远程导览和 S4 双机马戏表演。云端与 NAS 默认使用“内存 SQL＋JSON 快照”，并在 `/healthz` 返回 `storage_mode=json-snapshot`；本地可使用 SQLite WAL。快照模式仅用于模拟联调，不提供生产级事务、并发写入或高可用保证。Kubernetes、EMQX、PostgreSQL、Sidecar 沙箱、多副本与万级压测是后续迁移目标，不属于当前已验收能力。

## 目录约定

部署所需的代码都在本仓库内，不需要再把多个仓库放在同一父目录：

- `packages/core`：连接器核心
- `packages/risk-reduction`：独立风险减量库，含 `insurance-platform.js`
- `adapters/dji-cloud`、`adapters/delivery-workflow`、`adapters/agibot`：模拟适配器
- `apps/console`：React 控制台
- `deploy`：本目录，含 Compose、Nginx 示例和冒烟检查

控制台的 `npm ci` 和 `npm run build` 在镜像构建过程中完成；云端／NAS 主机只需 Docker，不需要安装 Node.js。

## 构建与启动

```bash
# 在仓库根目录执行
docker build -t ousif-connector:0.10.0 .
docker compose -f deploy/compose.dev.yml up -d
```

也可以让 Compose 直接构建：`docker compose -f deploy/compose.dev.yml up -d --build`。

根目录的 `Dockerfile` 分两段：先用 `VITE_BASE=/ousif-lab/` 构建控制台，再把核心、`packages/risk-reduction` 和三个适配器的 `src/` 装入运行镜像，并通过 npm workspaces 链接 `@ousif/risk-reduction`。核心启动时加载 `RiskReductionService` 和 `InsurancePlatformService`，缺少 `insurance-platform.js` 或导出时直接报错。`smoke-adapters.mjs` 逐个动态导入适配器文件、检查 `live=false` 并执行健康检查；在仓库根目录运行 `npm run test:adapters` 即可，清单包含 D1 的 `agibot-d1-ultra.js`。CI 每次提交都会构建镜像并检查 `/healthz`。

旧版群晖 Container Manager 可使用等价的 `/usr/local/bin/docker-compose -f deploy/compose.dev.yml up -d --build`；离线升级使用 `docker load` 后加 `--no-build`。

容器使用非 root 用户、删除全部 capabilities、启用 `no-new-privileges`，并通过 `/app/data` 持久化模拟数据。`OUSIF_ALLOW_LIVE=false` 固定为模拟环境。

## 实验室真机只读接入

`compose.lab.yml` 用于在实验室电脑上只读接入真机。**不要在公网服务器上运行它**，公网服务器始终使用上面的 `compose.dev.yml`。

```bash
cp deploy/lab.env.example deploy/lab.env          # 填写 OUSIF_API_KEY，生成方法写在文件里
docker compose --env-file deploy/lab.env -f deploy/compose.lab.yml up -d --build
curl --fail http://127.0.0.1:18080/healthz
```

在同一台电脑的浏览器打开 `http://127.0.0.1:18080/`，输入访问密钥进入控制台。随后按 `ousif-docs` 的设备接入手册启动边缘代理，设备会以“真机 · 只读”出现在“设备与接入”页。

| 与联调环境的差别 | 说明 |
| --- | --- |
| `OUSIF_ALLOW_LIVE=true` | 允许登记真机，并强制要求 `OUSIF_API_KEY`；没有密钥时，连接器拒绝启动 |
| 不发送任何指令 | 对真机的指令一律返回 409 并写入审计，软件停止也不例外。需要停止时，由现场人员用遥控器或急停 |
| 在线状态 | 15 秒没有收到新状态就显示离线，可用 `OUSIF_LIVE_OFFLINE_AFTER_MS` 调整 |
| 部分模拟演示不可用 | S4 马戏表演，以及“接入与联调”中对智元模拟适配器的连通测试会报错，避免把模拟结果当成真机结果。演示请用联调环境 |
| 数据 | 使用独立的数据卷 `ousif-lab-data` 和 SQLite，不与模拟数据混放 |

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

确认版本为 `0.10.0`，`agibot-d1-ultra` 和 `agibot-aimrt` 均已加载且 `live=false`，接入目录包含九类设备与 Profile 版本。保险目录应显示风险模块 `0.2.0-draft.0`、16 个集合、12 类导入资源和无真实保险连接；bootstrap 一次返回完整工作区。在控制台实际执行保险中台机构→资产→检测→风险联动→维保→服务→模拟保险材料链，以及既有“接入与联调”六步、D1 建会话／站立／停止／释放和 X2 导览流程，再检查审计、单机档案和重启后回读。

升级前备份 `/app/data` 对应卷和现有 Nginx 配置。新版本先在独立端口 18081 预检、通过健康检查，再切换代理；回滚时恢复升级前运行的镜像与配置（例如从 `0.9.0-draft.0` 升级时，即 `ousif-connector:0.9.0-draft.0`）；`0.9.0-draft.0` 至 `0.10.0` 的数据库格式相同，不需要迁移。不得用强制推送、未验证镜像或开发机测试数据库覆盖另一环境。

## 设备专项指南

- `ousif-docs/devices/`：真机接入手册，写给硬件工程师和部署工程师，从这里开始。
- `ousif-docs/DEVICE_PROFILE_ONBOARDING.md`：CR-014 通用 Profile、设备自检、动态参数、可视化联调和实机六环节。
- `ousif-docs/D1_ULTRA_TELEOP_DEPLOYMENT.md`：HighLevel 边界、心跳、云端／NAS、实机门禁和恢复。
- `ousif-docs/X2_REMOTE_GUIDE_DEPLOYMENT.md`：低频导览／讲解、云端／NAS、接管和回滚。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
