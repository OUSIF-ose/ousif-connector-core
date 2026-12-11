# OUSIF Connector

> OUSIF 连接器中台参考实现：核心、风险减量库、适配器、控制台和部署清单放在同一个仓库里，一起测试、一起构建、一起发版。

当前版本 `0.9.0-draft.0`，是 Node.js 单节点工程初稿，只连接模拟设备，不连接或控制实机。

## 目录

| 路径 | 内容 | 原仓库 |
| --- | --- | --- |
| `packages/core` | 连接器核心：统一信封、控制租约、设备 Profile、授权、保险中台存储与 HTTP API | ousif-connector-core |
| `packages/risk-reduction` | 独立风险减量库与保险协作逻辑（`@ousif/risk-reduction`） | ousif-risk-reduction |
| `adapters/dji-cloud` | DJI Cloud 只读映射演示（`@ousif/adapter-dji-cloud`） | ousif-adapter-dji |
| `adapters/delivery-workflow` | 美团配送流程边界适配（`@ousif/adapter-delivery-workflow`） | ousif-adapter-ugv |
| `adapters/agibot` | 智元灵犀 X2 与 D1 Ultra 模拟适配器（`@ousif/adapter-agibot`） | ousif-adapter-robot |
| `apps/console` | React 控制台 | ousif-console |
| `deploy` | Compose、Nginx 示例、冒烟检查与部署说明 | ousif-manifests |
| `legacy/phase1` | 早期 Python 历史模拟器，只作追溯 | ousif-connector-core 的 `phase1/` |

各目录保留了原仓库的完整提交历史。

## 快速开始

要求 Node.js 24 或更高版本。

```bash
npm install            # 建立 npm workspaces 链接，没有第三方运行依赖
npm test               # 全部测试：核心 80 项、风险库 17 项、适配器 27 项，并检查中英文文档
npm run test:adapters  # 逐个加载 4 个适配器文件并执行健康检查
npm start              # 启动连接器核心，默认端口 8080
```

控制台开发：`npm run console:install`，然后 `npm run console:dev`，在浏览器打开 `http://localhost:7100/`。

## 构建与部署

```bash
docker build -t ousif-connector:0.9.0-draft.0 .
docker compose -f deploy/compose.dev.yml up -d
```

详见 [deploy/README.md](deploy/README.md)。

## 相关仓库

- [ousif-protocol-spec](https://github.com/OUSIF-ose/ousif-protocol-spec)：机器可读契约
- [ousif-conformance-suite](https://github.com/OUSIF-ose/ousif-conformance-suite)：一致性测试
- [ousif-docs](https://github.com/OUSIF-ose/ousif-docs)：标准草案、发布说明与设备手册

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。GitHub 主站为 [OUSIF-ose](https://github.com/OUSIF-ose)，Gitee 国内镜像为 [ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
