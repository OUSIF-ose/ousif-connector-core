# OUSIF DJI Cloud API Adapter

> 大疆 Cloud API 的只读报文映射与任务报文预览。当前版本不连接真实 Broker，不声明任何机型兼容或控制认证。

## 已实现

- 识别 `sys/product/{sn}/status` 的 `update_topo` 拓扑消息。
- 将 `thing/product/{sn}/osd` 样例映射为 OUSIF 遥测、位置与电量。
- 识别事件 Topic，以及 `services_reply` 的服务受理结果。
- 明确区分厂商 `result=0` 与物理执行完成。
- 生成 `flighttask_prepare` 的**非实机映射预览**；缺少 KMZ、机型／固件和安全审核时标记 `live_valid=false`。
- 未登记 Topic／方法标记为不支持，不自动透传为 OUSIF 能力。

## 文件

- `src/index.js`：适配器 SPI、解析与映射预览。
- `mappings/dji-cloud.readonly.json`：版本化映射及证据等级。
- `fixtures/`：公开结构编写的模拟样例。
- `test/adapter.test.js`：OSD、受理回包、未知 Topic 和非实机预览测试。

```bash
npm test
```

当前 4 项测试通过。接入核心后还会执行跨仓库一致性用例。

## 官方资料与实机门槛

- [DJI Cloud API Topic Definition](https://developer.dji.com/doc/cloud-api-tutorial/en/api-reference/dock-to-cloud/mqtt/topic-definition.html)
- [DJI Dock 2 航线管理](https://developer.dji.com/doc/cloud-api-tutorial/cn/api-reference/dock-to-cloud/mqtt/dock/dock2/wayline.html)
- [DJI DRC 与实时控制](https://developer.dji.com/doc/cloud-api-tutorial/en/feature-set/dock-feature-set/drc.html)

真实接入必须补充设备型号、机场、固件、Cloud API 版本、Broker／TLS、控制权限、完整任务参数、异常恢复和实机报告。DRC、FTS、起飞、返航等高风险能力不在当前版本开放。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## English

> English companion for international contributors. The Chinese text above is the working source of truth; this section is maintained in sync with it.

**Scope:** Read-only DJI Cloud API message mapping and flight-task preview; no live broker connection and no device compatibility claim.

**What it does:** Recognizes `update_topo` topology messages, maps `thing/product/{sn}/osd` samples to OUSIF telemetry/position/battery, recognizes event topics and `services_reply`, distinguishes vendor `result=0` from physical completion, and generates a **non-live** `flighttask_prepare` mapping preview with `live_valid=false`.
**Files:** `src/index.js` (adapter SPI), `mappings/dji-cloud.readonly.json` (versioned mapping and evidence level), `fixtures/`, `test/adapter.test.js`.
**Quick start:** `npm test` (4 passing tests). Cross-repository consistency cases run only when integrated with the core.
**Boundaries:** Real integration requires model, dock, firmware, Cloud API version, broker/TLS, control authorization, complete task parameters, exception recovery and on-device reports. DRC, FTS, take-off and return-to-home are out of scope.

**Contributing:** Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/OUSIF-ose/.github/blob/main/CONTRIBUTING.md) and [ousif-docs/COMMUNITY.md](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md). Please label evidence as *implemented*, *simulated*, *pending integration* or *planned*; never present plans or simulations as certified results.

**License:** Apache-2.0.

**Mirrors:** [GitHub OUSIF-ose](https://github.com/OUSIF-ose) (international primary) | [Gitee ousif](https://gitee.com/ousif) (China mirror).
