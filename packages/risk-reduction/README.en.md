# OUSIF Risk Reduction

> Independent risk-reduction and insurance-platform domain library: risk events, devices, operators, demonstration assessments, mitigation, asset/component databases, inspection and maintenance, service entitlements, simulated policies and evidence manifests. It never determines premiums, underwriting, coverage liability or payment automatically.

[阅读完整中文版](README.md)

## Status

Version `0.2.0-draft.0` accompanies connector release `0.9.0-draft.0` and is licensed under Apache-2.0. Every insurance interaction is simulated. The only existing provider is `SIM-INSURER-01`, with `live_connection=false`.

The new `InsurancePlatformService` covers 11 organization roles, 7 asset classes, 13 component types, 16 persisted collections, 12 CSV import resources and idempotent linkage from non-PASS inspections to risk reduction. OEM models, asset instances, component models and component instances are stored separately; service contracts, maintenance entitlements and insurance policies are separate objects.

## Usage

Node.js 24 or later is required; there are no third-party runtime dependencies.

```bash
npm test
```

```js
import { RiskReductionService } from './src/index.js';
import { InsurancePlatformService } from './src/insurance-platform.js';
const risk = new RiskReductionService({ repository, deviceDirectory, clock: Date.now });
const insurance = new InsurancePlatformService({ repository, deviceDirectory, riskService: risk, clock: Date.now });
```

The caller must inject:

- `repository.get/list/save/audit` for tenant-isolated persistence and audit; optional `databaseOverview` returns projection-table counts.
- `deviceDirectory.get(tenant, deviceId)` to verify that event/policy devices and linked asset devices are registered.
- `riskService`, allowing the insurance platform to reuse existing event, assessment and mitigation services.
- `clock` as a testable time source.

The connector core depends on `@ousif/risk-reduction` through npm workspaces and loads this package through `packages/core/src/risk-runtime.js`; development and images use the same code. A missing `insurance-platform.js` fails explicitly rather than silently degrading.

## Risk and simulated-insurance workflow

1. `createEvent` requires a registered device, explicit operator and role, occurrence time, severity, exposure, vulnerability, uncertainty, description and evidence metadata.
2. `assess` uses `OUSIF-DEMO-RISK@1.0.0` for a reproducible demonstration score with rule version and factors. It is not an actuarial model and does not directly control devices.
3. `createMitigation / completeMitigation` creates post-assessment tasks and preserves assignee, actual completer, due date, result and evidence ID.
4. `createPolicy / checkCoverage` registers a `SIMULATED_UNVERIFIED` policy and prechecks event time, device scope and event type for human review only.
5. `createClaim / submitClaim` creates an evidence-manifest digest after assessment. A matching operator and successful prechecks permit simulated submission as `PENDING_INSURER_REVIEW`.

`RECEIVED_SIMULATED` is a simulated receipt, not live insurer acceptance. `PENDING_HUMAN_REVIEW` is not approval, denial or payment.

## Insurance-platform domain services

- **Organizations and credentials:** insurer, broker, OEM, component supplier, operator, maintainer, testing, certification, financing, platform and regulator roles; registration references, capability scopes, validity and verification state.
- **Assets and components:** models, instances, connector-device links, separation of statutory/internal identifiers, provenance, lots, installation, removal, replacement and calibration.
- **Operators and runtime:** pseudonymous subjects, privacy notice, purpose, retention deadline, control mode/session, health, battery and evidence.
- **Inspection and maintenance:** report types, standards, results, findings, work orders, actual completer, completion evidence, calibration and residual disposition.
- **Service and insurance collaboration:** separate warranty, extended warranty, service contract, maintenance package and insurance-policy types; product terms versions, internal review and publicity approval.
- **Inspection-risk linkage:** a non-PASS inspection linked to a registered connector device reuses RiskEvent, demonstration assessment and Mitigation. Repetition returns the existing linkage; no device control or insurance decision follows.
- **Single-asset dossier:** asset, model, owner, components, runtime, inspections, maintenance, service plans, existing simulated policies and risk events.

## Synthetic CSV examples

`examples/insurance/` contains 18 synthetic rows across 12 resources, `manifest.json` and bilingual instructions. Arrays use `|`; JSON columns follow the manifest. Each batch contains 1–500 rows.

Always preview with `dry_run=true`, then formally import exactly the same content. A `VALIDATED` preview is not storage. Formal results are `COMPLETED`, `PARTIAL` or `FAILED`; partial success is never reported as complete.

Machine-readable request fields are in `ousif-protocol-spec/schemas/insurance-platform.schema.json`; the complete API is in `ousif-protocol-spec/openapi.yaml`.

## Security and privacy

Never place passwords, tokens, private keys, identity-card numbers, financial accounts or unnecessary personal information in events, evidence, policy-document references, CSV or logs. Production integration additionally requires formal identity, tenant authorization, evidence signing and preservation, privacy and retention policies, and professional insurance and legal review. Partner links default to `PRIVATE` and require separate approval before `PUBLIC_APPROVED`.

See `ousif-docs/standards/insurance/`, `ousif-docs/INSURANCE_PLATFORM.en.md`, `ousif-docs/INSURANCE_PARTICIPANT_GUIDE.en.md` and `ousif-docs/AUTHORIZATION_RISK_REDUCTION.en.md` for standards candidates and role-based procedures.
