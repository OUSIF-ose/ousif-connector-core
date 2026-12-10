# OUSIF Risk Reduction

> 独立风险减量与保险中台领域库：风险事件、设备、操作者、演示评分、减量措施、整机与零部件数据库、检测维保、服务权益、模拟保单及证据清单。不自动决定保险费率、承保、保险责任或赔付。

[Read the complete English translation](README.en.md)

## 状态

`0.2.0-draft.0` 是 `0.9.0-draft.0` 连接器工程的配套模块，采用 Apache-2.0 许可。所有保险行为均为模拟，唯一既有保险提供方为 `SIM-INSURER-01`，`live_connection=false`。

新增 `InsurancePlatformService` 覆盖 11 类机构角色、7 类整机资产、13 类零部件、16 个持久化集合、12 类 CSV 导入资源及检测异常到风险减量的幂等联动。主机厂型号、整机实例、零部件型号和实例分别存储，服务合同、维保权益和保险保单分别建模。

## 使用

要求 Node.js 24 或更高版本，无第三方运行依赖。

```bash
npm test
```

```js
import { RiskReductionService } from './src/index.js';
import { InsurancePlatformService } from './src/insurance-platform.js';
const risk = new RiskReductionService({ repository, deviceDirectory, clock: Date.now });
const insurance = new InsurancePlatformService({ repository, deviceDirectory, riskService: risk, clock: Date.now });
```

调用方必须注入：

- `repository.get/list/save/audit`：租户隔离的持久化和审计；可选 `databaseOverview` 提供投影表计数。
- `deviceDirectory.get(tenant, deviceId)`：确认事件、保单设备和资产关联设备已登记。
- `riskService`：保险平台复用既有事件、评估和减量服务。
- `clock`：可测试的时间源。

连接器核心以 npm workspaces 依赖 `@ousif/risk-reduction`，通过 `packages/core/src/risk-runtime.js` 加载本包，开发和镜像使用同一份代码；缺少 `insurance-platform.js` 时明确失败，不静默退化。

## 风险与模拟保险闭环

1. `createEvent`：要求已登记设备、明确操作员及角色、发生时间、严重度、暴露度、脆弱性、不确定性、描述和证据元数据。
2. `assess`：以 `OUSIF-DEMO-RISK@1.0.0` 计算可复现的演示分数，保留规则版本和因子；不是精算模型，不直接控制设备。
3. `createMitigation / completeMitigation`：评估后创建任务，分别记录负责人、实际完成人、期限、结果和证据 ID。
4. `createPolicy / checkCoverage`：登记 `SIMULATED_UNVERIFIED` 模拟保单，按事件时间、设备范围和事件类型预核对；结果仅供人工审核。
5. `createClaim / submitClaim`：评估后生成证据清单摘要；相同操作员且全部事件满足预核对后，模拟提交为 `PENDING_INSURER_REVIEW`。

`RECEIVED_SIMULATED` 是模拟回执，不是保险公司真实受理；`PENDING_HUMAN_REVIEW` 不是批准、拒赔或赔付。

## 保险中台领域服务

- 机构与资质：保险、经纪、主机厂、零部件、运营、维保、检测、认证、融资租赁、平台和监管角色；登记引用、能力范围、有效期与核验状态。
- 整机与零部件：型号、实例、连接器设备关联、法定／内部标识分离、来源、批次、装拆、更换和校准。
- 操作者与运行：去标识化主体、隐私告知、目的、保存期限、控制模式、控制会话、健康、电量和证据。
- 检测与维保：报告类型、标准、结果、发现项、工单、实际完成人、完成证据、校准与残值处置。
- 服务与保险协同：保修、延保、服务合同、维保权益和保险计划分型；产品条款版本、内部审核和合作公开审批。
- 检测异常联动：非 PASS 且资产已关联连接器设备时，复用 RiskEvent、演示评分和 Mitigation；重复请求返回既有联动，不自动控机或决定保险责任。
- 单机档案：汇集整机、型号、所有方、部件、运行、检测、维保、服务、既有模拟保单和风险事件。

## CSV 合成示例

`examples/insurance/` 提供 12 类资源的 18 行合成记录、`manifest.json` 和中英文说明。数组使用 `|`，JSON 列按清单编码；每批 1–500 行。

必须先 `dry_run=true` 预览，再对同一内容执行正式写入。预览为 `VALIDATED` 不代表已入库；正式结果为 `COMPLETED`、`PARTIAL` 或 `FAILED`，部分失败不得伪报全部成功。

机器可读请求字段见 `ousif-protocol-spec/schemas/insurance-platform.schema.json`，完整 API 见 `ousif-protocol-spec/openapi.yaml`。

## 安全与隐私

不得向事件、证据、保单文档引用、CSV 或日志写入口令、Token、私钥、个人证件、金融账户或不必要的个人信息。生产对接须增加正式身份认证、租户授权、证据签名与保全、隐私和留存策略、保险及法律专业复核。合作关系默认 `PRIVATE`，未经独立公开审批不得标记 `PUBLIC_APPROVED`。

标准候选与角色操作见 `ousif-docs/standards/insurance/`、`ousif-docs/INSURANCE_PLATFORM.md`、`ousif-docs/INSURANCE_PARTICIPANT_GUIDE.md` 和 `ousif-docs/AUTHORIZATION_RISK_REDUCTION.md`。
