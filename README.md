# OUSIF Connector

[![CI](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ci.yml)
[![ROS 2](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ros2.yml/badge.svg?branch=main)](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ros2.yml)
[![Release](https://img.shields.io/github/v/release/OUSIF-ose/ousif-connector-core?label=release)](https://github.com/OUSIF-ose/ousif-connector-core/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

> OUSIF 连接器中台参考实现：核心、风险减量库、适配器、控制台和部署清单放在同一个仓库里，一起测试、一起构建、一起发版。

当前版本 `0.10.0`，是 Node.js 单节点参考实现。公开部署只连接模拟设备；在实验室里，任何厂商的真机都可以通过边缘代理只读接入，不用改连接器的代码。目前写好读取程序的有智元 D1 Ultra 和灵犀 X2；使用 MAVLink、VDA 5050 或 ROS 2 标准消息的设备有通用的读取程序，还没有在真机上用过。连接器不会向真机发送任何指令，软件停止也不发送。

## 目录

| 路径 | 内容 | 原仓库 |
| --- | --- | --- |
| `packages/core` | 连接器核心：统一信封、控制租约、设备 Profile、授权、保险中台存储与 HTTP API | ousif-connector-core |
| `packages/risk-reduction` | 独立风险减量库与保险协作逻辑（`@ousif/risk-reduction`） | ousif-risk-reduction |
| `packages/edge` | 真机只读接入的公共部分，所有厂商共用：可以安装的 Python 包 `ousif-edge`，包括边缘代理、通用状态字段、检查命令和新厂商生成命令，MAVLink、VDA 5050、ROS 2 三种协议的通用只读读取程序，以及演练用的示例厂商（`@ousif/edge`） | — |
| `adapters/dji-cloud` | DJI Cloud 只读映射演示（`@ousif/adapter-dji-cloud`） | ousif-adapter-dji |
| `adapters/delivery-workflow` | 美团配送流程边界适配（`@ousif/adapter-delivery-workflow`） | ousif-adapter-ugv |
| `adapters/agibot` | 智元灵犀 X2 与 D1 Ultra：模拟适配器，以及读取真机状态的程序（`edge/`）（`@ousif/adapter-agibot`） | ousif-adapter-robot |
| `apps/console` | React 控制台 | ousif-console |
| `deploy` | Compose（联调环境和实验室真机环境）、Nginx 示例、冒烟检查与部署说明 | ousif-manifests |
| `legacy/phase1` | 早期 Python 历史模拟器，只作追溯 | ousif-connector-core 的 `phase1/` |

各目录保留了原仓库的完整提交历史。

## 快速开始

要求 Node.js 24 或更高版本。

```bash
npm install            # 建立 npm workspaces 链接，没有第三方运行依赖
npm test               # 全部测试：核心、风险库、适配器和边缘代理，并检查中英文文档
npm run test:adapters  # 逐个加载 4 个适配器文件并执行健康检查
npm start              # 启动连接器核心，默认端口 8080
npm run new-adapter -- acme r2  # 为新厂商 acme 的型号 r2 生成一套可以运行的文件
npm run edge -- check           # 检查每个厂商的适配文件，与安装 ousif-edge 后执行 ousif-edge check 相同
```

控制台开发：`npm run console:install`，然后 `npm run console:dev`，在浏览器打开 `http://localhost:7100/`。

## 构建与部署

```bash
docker build -t ousif-connector:0.10.0 .
docker compose -f deploy/compose.dev.yml up -d
```

详见 [deploy/README.md](deploy/README.md)。要接入真机，或者给新厂商做适配，请从 `ousif-docs` 的[设备接入手册](https://github.com/OUSIF-ose/ousif-docs/tree/main/devices)开始。

## 版本与发布

版本号只以 `package.json` 为准。`packages/core/package.json` 的 `ousif.specVersion` 和 `ousif.conformanceVersion` 声明本版本对应的规范和一致性测试版本。

发布时先合并更新了版本号和 `releases/vX.Y.Z.md` 发布说明的 PR，再由 Owner 在 Actions 页对 `main` 运行 `Release` 工作流（或推送 `vX.Y.Z` tag）。`release.yml` 会核对版本号，重新运行全部测试、控制台构建和镜像构建，用声明版本的一致性测试对镜像跑全部用例；全部通过后才创建 tag 和 GitHub Release，并附上一致性测试报告和边缘代理的安装包（`ousif-edge`，文件名以 `.whl` 结尾）。把镜像推送到 GitHub 容器仓库、把安装包发布到 PyPI 这两步默认关闭，Owner 把仓库变量 `OUSIF_PUBLISH_IMAGE`、`OUSIF_PUBLISH_PYPI` 设为 `true` 后才执行。各版本的说明见 [Releases](https://github.com/OUSIF-ose/ousif-connector-core/releases) 和 `releases/` 目录。

## 相关仓库

- [ousif-protocol-spec](https://github.com/OUSIF-ose/ousif-protocol-spec)：机器可读契约
- [ousif-conformance-suite](https://github.com/OUSIF-ose/ousif-conformance-suite)：一致性测试
- [ousif-docs](https://github.com/OUSIF-ose/ousif-docs)：标准草案、发布说明与设备手册

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。GitHub 主站为 [OUSIF-ose](https://github.com/OUSIF-ose)，Gitee 国内镜像为 [ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
