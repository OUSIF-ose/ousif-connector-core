# ousif-manifests

> OUSIF 部署清单与 Helm Charts：面向集群化阶段的编排配置。

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

## 关于 OUSIF

OUSIF 用适配器把厂商私有协议翻译为统一开放标准，让设备一次接入、全域互联，平台一次开发、多品牌即插即用。

- GitHub: https://github.com/OUSIF-ose ｜ Gitee: https://gitee.com/calvinusys
- 运行参考站点：https://152.136.39.242/ousif/
- 交流与调研演示：http://43.136.64.97/

## 本仓库定位

| 项目 | 内容 |
|---|---|
| 层级 | 部署与编排 |
| 格式 | Kubernetes YAML / Helm |
| 责任 SIG | Infra SIG |
| 许可 | Apache-2.0 |
| 成熟度 | 规划中；站点当前为单节点 SQLite WAL |

## 与站点部署现状的对应

站点 v0.6.0 的运行环境为 Node.js 24 + React + SQLite WAL，适用于单节点联调。系统设置页明确列出后续建设：Go 核心、PostgreSQL、EMQX、Kubernetes 与多租户集群，需要后续工程迁移与容量验收。

本仓库承载上述迁移目标的清单基线：

- 中台服务与控制台的容器化描述
- 消息中间件（EMQX / MQTT 5.0 桥）与持久化（PostgreSQL）配置
- 多租户工作空间隔离与密钥注入（含 GITEE_TOKEN 一类 Secret 的部署约定）

## 边界

当前清单不代表已完成集群高可用、万级压测或生产验收；落地前须完成容量验证与安全评审。

## 参与共建

CLA/DCO 双轨；基础设施变更需附部署验证记录。工具包与共建任务见 https://github.com/OUSIF-ose/ousif-cli/releases/download/adapter-kit-v0.6.0/ousif-adapter-kit.zip 和 https://152.136.39.242/ousif/#adapters 。GitHub/Gitee 通过镜像工作流对齐。

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。
