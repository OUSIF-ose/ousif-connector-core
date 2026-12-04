# OUSIF Deployment Manifests

> OUSIF 连接器初稿的本地、腾讯轻量云和群晖 NAS 容器化部署基线。

当前提供单节点联调环境：Node.js 24＋预构建 React 控制台。云端与 NAS 默认使用“内存 SQL＋JSON 快照”，并在 `/healthz` 返回 `storage_mode=json-snapshot`；本地可使用 SQLite WAL。快照模式仅用于模拟联调，不提供生产级事务、并发写入或高可用保证。Kubernetes、EMQX、PostgreSQL、Sidecar 沙箱、多副本与万级压测是后续迁移目标，不属于当前已验收能力。

## 目录约定

以下仓库应位于同一父目录：

- `ousif-connector-core`
- `ousif-console`
- `ousif-adapter-dji`
- `ousif-adapter-ugv`
- `ousif-adapter-robot`
- `ousif-manifests`

先在开发机完成控制台的 `npm ci` 和 `npm run build`；云端／NAS 主机只需 Docker，不需要安装 Node.js。

## 构建与启动

```bash
cd ousif-manifests
bash build-local.sh
docker compose -f compose.dev.yml up -d --build
```

旧版群晖 Container Manager 可使用等价的 `/usr/local/bin/docker-compose -f compose.dev.yml up -d --build`。

容器使用非 root 用户、删除全部 capabilities、启用 `no-new-privileges`，并通过 `/app/data` 持久化 SQLite。`OUSIF_ALLOW_LIVE=false` 固定为模拟环境。

## 端口与代理

默认 `OUSIF_BIND_HOST=127.0.0.1`、`OUSIF_BIND_PORT=18080`，仅允许宿主机 Nginx 回环代理。腾讯云在现有站点 server 块中引用 `nginx/ousif-lab.conf.example` 的 location 内容，公开入口为 `/ousif-lab/`，不覆盖原首页。

NAS 局域网调试可在 `.env` 设置：

```dotenv
OUSIF_BIND_HOST=0.0.0.0
OUSIF_BIND_PORT=18080
```

随后通过 `http://192.168.3.71:18080/ousif-lab/` 访问。仅在可信局域网开放；公网暴露必须另行配置 TLS、访问控制和安全评审。

`OUSIF_API_KEY` 可用于保护北向 API；若启用，调用方需发送 `X-API-Key`。当前公开页面未内置账号系统，因此云端公开模拟入口不应放置任何敏感或真实设备数据。

## 验证与回滚

```bash
curl http://127.0.0.1:18080/healthz
curl http://127.0.0.1:18080/connector/v1/demo/system
```

升级前备份 `/app/data` 对应卷和现有 Nginx 配置。新版本先构建、通过健康检查，再切换代理；回滚时恢复旧镜像与配置。不得用强制推送或未验证镜像覆盖另一环境。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。
