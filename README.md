# ousif-console

> OUSIF Web 控制台：运行总览、设备台账、协议开发、场景协同与事件审计。

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

## 关于 OUSIF

OUSIF 用适配器把厂商私有协议翻译为统一开放标准，让设备一次接入、全域互联，平台一次开发、多品牌即插即用。

- GitHub: https://github.com/OUSIF-ose ｜ Gitee: https://gitee.com/calvinusys
- 运行参考站点：https://152.136.39.242/ousif/
- 交流与调研演示：http://43.136.64.97/

## 本仓库定位

| 项目 | 内容 |
|---|---|
| 层级 | Web 控制台（前端） |
| 技术栈 | React；站点 v0.6.0 运行于 Node.js 24 + SQLite WAL |
| 责任 SIG | Console SIG / Adapter SIG |
| 许可 | Apache-2.0 |

## 站点已实现的导航

- 运行管理：运行总览、设备管理、连接器运行、运行大屏
- 接入开发：厂家接入向导、产品与能力、协议开发、适配器中心
- 协同与管理：指令工作台、场景协同、事件与审计、企业与项目、开放接口、开发者共建

控制台展示真实与模拟设备分别标记；登记身份不代表具备控制权限。场景运行等级（正常 / 受限 / 降级 / 中止）在任务创建、启动与指令下发时强制执行，声明立即生效并记录审计。

## 适配器中心口径

站点 `https://152.136.39.242/ousif/#adapters` 目录共 5 项：3 条可用通道（HTTP / WebSocket / MQTT 5.0），2 个待共建方向（DJI Cloud / Unitree）。控制台按「按接口授权与联调证据逐步扩展」展示，不宣称厂商兼容认证。

## 边界

当前为单节点联调控制台；集群高可用、mTLS/PKI、万级压测与生产安全验证属于后续建设，不在已实现范围内。

## 参与共建

CLA/DCO 双轨；共建任务与工具包见 https://152.136.39.242/ousif/#adapters 和 https://github.com/OUSIF-ose/ousif-cli/releases/download/adapter-kit-v0.6.0/ousif-adapter-kit.zip 。GitHub/Gitee 通过镜像工作流对齐。

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。
