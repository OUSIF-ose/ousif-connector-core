# OUSIF Risk Reduction

> Independent risk-reduction library and simulated insurance-document interfaces. It stores events, devices, operators, demonstration assessments, mitigation, simulated policies and evidence manifests. It never determines coverage liability, premiums or payment automatically.

[阅读完整中文版](README.md)

## Status

Version `0.1.0-draft.0` accompanies connector release `0.8.0-draft.0` and is licensed under Apache-2.0. Every insurance interaction is simulated. The only provider is `SIM-INSURER-01`, with `live_connection=false`.

## Usage

Node.js 24 or later is required; there are no third-party runtime dependencies.

```bash
npm test
```

```js
import { RiskReductionService } from './src/index.js';
const risk = new RiskReductionService({ repository, deviceDirectory, clock: Date.now });
```

The caller must inject:

- `repository.get/list/save/audit` for tenant-isolated persistence and audit.
- `deviceDirectory.get(tenant, deviceId)` to verify that event and policy devices are registered.
- `clock` as a testable time source.

The connector loads this repository during development through `src/risk-runtime.js`, and loads `vendor/risk-reduction/index.js` in the image. A missing packaged module fails explicitly; it never silently degrades to an unpersisted implementation.

## Business workflow

1. `createEvent` requires a registered device, explicit operator and role, occurrence time, severity, exposure, vulnerability, uncertainty, description and evidence metadata.
2. `assess` uses `OUSIF-DEMO-RISK@1.0.0` for a reproducible demonstration score with rule version and factors. It is not an actuarial model and does not directly control devices.
3. `createMitigation / completeMitigation` creates post-assessment tasks and preserves assignee, actual completer, due date, result and evidence ID.
4. `createPolicy / checkCoverage` registers a `SIMULATED_UNVERIFIED` policy and prechecks event time, device scope and event type for human review only.
5. `createClaim / submitClaim` creates an evidence-manifest digest after assessment. A matching operator and successful prechecks permit simulated submission as `PENDING_INSURER_REVIEW`.

`RECEIVED_SIMULATED` is a simulated receipt, not live insurer acceptance. `PENDING_HUMAN_REVIEW` is not approval, denial or payment.

## Security and privacy

Never place passwords, tokens, private keys or unnecessary personal information in events, evidence, policy-document references or logs. Production integration additionally requires formal identity, tenant authorization, evidence signing and preservation, privacy and retention policies, and professional insurance and legal review.

See `ousif-docs/AUTHORIZATION_RISK_REDUCTION.en.md` for the standards candidate and `ousif-protocol-spec/openapi.yaml` for the API.
