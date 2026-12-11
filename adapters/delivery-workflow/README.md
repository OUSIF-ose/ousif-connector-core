# OUSIF UGV & Delivery Workflow Adapter

> 低速无人系统与物流配送场景的接口基线。本版本新增“美团物流场景”的 OUSIF 北向工作流演示，不是美团私有 API 客户端，也不是具体无人车驱动。

## 当前交付

- `src/meituan-delivery.js`：订单引用、运输段状态、交接与异常的工作流边界。
- `schemas/delivery-workflow.schema.json`：`ousif.delivery.v1` 机器可读接口。
- `fixtures/handoff.json`：PREPARE 阶段交接样例。
- `test/delivery.test.js`：交接映射、缺失字段拒绝和“不虚构厂商报文”测试。

```bash
npm test
```

当前 3 项测试通过。`vendor_message=null`、`live_valid=false` 是有意设计：截至本草案核验时，未找到可公开核验的美团无人机设备控制／调度 API 文档，因此不虚构路径、字段或兼容结论。

## 业务边界

OUSIF 只处理订单引用、运输段、交接和审计所需数据；订单经营、支付、结算、法定审批和真实设备控制仍由相应责任系统承担。运输段完成不能自动推定实物交接完成，开舱与签收需要独立授权和证据。

## 后续标准工作

- 继承并桥接 T/SSCIA 001-2023，但需修正旧版字段类型、Topic、幂等、TLS 与复制编辑缺陷。
- VDA 5050 适配必须明确 v2.x 或 3.0，不笼统宣称兼容；v3.0 的自由导航区域和路径共享另作 Profile。
- 无人车真实接入需登记厂商接口、固件、回执、旧租约拒绝、本地停止和现场验证。

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## English

> English companion for international contributors. The Chinese text above is the working source of truth; this section is maintained in sync with it.

**Scope:** Low-speed unmanned ground systems and delivery workflow interface baseline; includes a northbound OUSIF delivery workflow demo, not a Meituan private API client or a vehicle driver.

**What it does:** `src/meituan-delivery.js` defines order references, transport segment state, handoff and exception boundaries; `schemas/delivery-workflow.schema.json` provides the machine-readable `ousif.delivery.v1` interface; `fixtures/handoff.json` shows a PREPARE-stage handoff.
**Quick start:** `npm test` (3 passing tests). `vendor_message=null` and `live_valid=false` are intentional: no publicly verifiable device control/dispatch API documentation was found, so no vendor fields or compatibility claims are invented.
**Boundaries:** OUSIF covers only order references, transport segments, handoff and audit data. Payments, statutory approvals and real vehicle control remain with their responsible systems. T/SSCIA 001-2023 bridging and VDA 5050 alignment require explicit versions and correction of legacy field/topic/idempotency issues.

**Contributing:** Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/OUSIF-ose/.github/blob/main/CONTRIBUTING.md) and [ousif-docs/COMMUNITY.md](https://github.com/OUSIF-ose/ousif-docs/blob/main/COMMUNITY.md). Please label evidence as *implemented*, *simulated*, *pending integration* or *planned*; never present plans or simulations as certified results.

**License:** Apache-2.0.

**Mirrors:** [GitHub OUSIF-ose](https://github.com/OUSIF-ose) (international primary) | [Gitee ousif](https://gitee.com/ousif) (China mirror).
