# OUSIF Risk Reduction

> 独立风险减量库与模拟保险材料接口。保存事件、设备、操作员、演示评分、减量措施、模拟保单和证据清单；不自动决定保险责任、费率或赔付。

[Read the complete English translation](README.en.md)

## 状态

`0.1.0-draft.0` 是 `0.8.0-draft.0` 连接器工程的配套模块，采用 Apache-2.0 许可。所有保险行为均为模拟，唯一提供方为 `SIM-INSURER-01`，`live_connection=false`。

## 使用

要求 Node.js 24 或更高版本，无第三方运行依赖。

```bash
npm test
```

```js
import { RiskReductionService } from './src/index.js';
const risk = new RiskReductionService({ repository, deviceDirectory, clock: Date.now });
```

调用方必须注入：

- `repository.get/list/save/audit`：租户隔离的持久化和审计。
- `deviceDirectory.get(tenant, deviceId)`：确认事件和保单设备已登记。
- `clock`：可测试的时间源。

连接器通过 `src/risk-runtime.js` 在开发时加载本仓库，在镜像中加载 `vendor/risk-reduction/index.js`；打包缺失时明确失败，不静默退化成无持久化实现。

## 业务闭环

1. `createEvent`：要求已登记设备、明确操作员及角色、发生时间、严重度、暴露度、脆弱性、不确定性、描述和证据元数据。
2. `assess`：以 `OUSIF-DEMO-RISK@1.0.0` 计算可复现的演示分数，保留规则版本和因子；不是精算模型，不直接控制设备。
3. `createMitigation / completeMitigation`：评估后创建任务，分别记录负责人、实际完成人、期限、结果和证据 ID。
4. `createPolicy / checkCoverage`：登记 `SIMULATED_UNVERIFIED` 模拟保单，按事件时间、设备范围和事件类型预核对；结果仅供人工审核。
5. `createClaim / submitClaim`：评估后生成证据清单摘要；相同操作员且全部事件满足预核对后，模拟提交为 `PENDING_INSURER_REVIEW`。

`RECEIVED_SIMULATED` 是模拟回执，不是保险公司真实受理；`PENDING_HUMAN_REVIEW` 不是批准、拒赔或赔付。

## 安全与隐私

不得向事件、证据、保单文档引用或日志写入口令、Token、私钥或不必要的个人信息。生产对接须增加正式身份认证、租户授权、证据签名与保全、隐私和留存策略、保险及法律专业复核。

标准候选与完整 API 说明见 `ousif-docs/AUTHORIZATION_RISK_REDUCTION.md` 和 `ousif-protocol-spec/openapi.yaml`。
