# ousif-connector-core

> OUSIF Connector Hub Core - device connection, protocol translation, message routing, data cache, security authentication.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

## About OUSIF

OUSIF (Open Unmanned Systems Interconnection Framework) is an open interconnection standard and connector hub for UAVs, UGVs, robots, USVs and urban infrastructure. Triple-helix model: standards organization + open-source community + commercial ecosystem.

- International main site (GitHub): https://github.com/OUSIF-ose
- China mirror (Gitee): https://gitee.com/calvinusys

> Repositories are hosted under the `OUSIF-ose` organization. Gitee mirrors remain under `calvinusys` pending a Gitee organization.

## Role in the project group

| Item | Value |
|---|---|
| Layer | Core framework |
| Language | Go |
| Owner SIG | Protocol SIG / Adapter SIG |
| License | Apache 2.0 |

## Roadmap

- [ ] v0.1.0-alpha - end-to-end physical device integration (M4)
- [ ] v0.9.0-beta - four-category device interoperability (M7)
- [ ] v1.0 - open-source release, dual-platform (M10)

## Contributing

Contributions follow the CLA/DCO dual-track agreement. Code must pass unit tests (coverage gate), static analysis and security scanning before merge.

## Phase 1 参考实现（已发布）

第一期示范代码位于 [`phase1/`](phase1/README.md)，覆盖连接器中台、5 类协议适配器、通用指令集、功能池、风险减量中台 RDP、可信安全 TISA、物理 AI/世界模型桥，以及 4 个示范场景接口。零第三方依赖，本地运行一致性自检：

```bash
cd phase1
python conformance.py
python cli.py run
```

社区说明书与开发者指南见 [`ousif-docs`](https://github.com/OUSIF-ose/ousif-docs)，协议唯一真源见 [`ousif-protocol-spec`](https://github.com/OUSIF-ose/ousif-protocol-spec)。

## 一页纸简介

- [调用库简介](LIBRARY_OVERVIEW.md) — 能力地图、最小调用示例、调用链与验证结果。
- [社区简介](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY_OVERVIEW.md) — 社区定位、仓库地图与参与方式。

## License

Apache License 2.0. See [LICENSE](LICENSE).
