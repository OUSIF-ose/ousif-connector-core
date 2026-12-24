# OUSIF Connector Core

> An executable OUSIF connector draft: unified contracts, device registry, telemetry, adapters, control leases, idempotent transactions, controlled teleoperation sessions and audit.
>
> This is the full English translation of [`README.md`](README.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](../../LICENSE)

## Current version

`0.10.0` is a runnable reference implementation, not a formal standards release or a certified production version.

| Capability | Current status |
|---|---|
| Single-node Node.js 24 + SQLite / explicit JSON snapshot service | Implemented; snapshot mode is for simulated integration only |
| Unified envelope fields and time/expiry validation | Implemented |
| Telemetry de-duplication with `message_id` | Implemented |
| Control leases, persistent generations and stale-lease rejection | Implemented |
| Separation of `ACCEPTED` from terminal states and reconciliation of `UNKNOWN` | Implemented |
| D1 in-memory teleoperation sessions, 20 Hz heartbeat, strictly increasing sequences and zero speed on timeout | Simulated implementation; sessions become invalid after a process restart |
| Lingxi X2 guide start/pause/resume/stop and narration scheduling | Low-frequency task interface and simulated adapter |
| S1/S2/S3 scenarios with complete audit | Implemented |
| S4 circus: X2 conductor, D1 performer, virtual fence and five linked cue groups | Simulated implementation with 18 transactions; jumps and backflips are not claimed as live-device capabilities |
| DJI, delivery workflow and AgiBot D1/X2 boundaries | Simulated adapters and interface examples |
| Read-only access of physical devices: registration, state reports, online state, refused and audited commands | Implemented for any vendor; readers exist for the AgiBot D1 Ultra and Lingxi X2 and have not run on a physical robot yet |
| mTLS/PKI, sidecar sandbox, EMQX cluster and 10k-device load testing | Not implemented and not claimed in this version |

## Blueprint target architecture

The revised blueprint defines the connector platform as the executable carrier of the OUSIF protocol system, not as the “unified whole” itself. The target architecture includes:

- Four engineering layers—protocol adaptation, data mapping, command middleware and service interfaces—and three foundations: the instruction pool, function pool and coordination center.
- Three planes: business orchestration, device control and independent safety. Central-cloud, regional and edge deployment tiers support disconnected autonomy and recovery reconciliation.
- Capability clusters comprise commands, attributes and events. Capability Level 1–3, data-protection L0–L3 and conformance-certification L1–L4 are declared separately.
- The target southbound topic is `ousif/{tenant_id}/{device_type}/{device_id}/{message_type}/{direction}`, with the protocol version carried by `spec_version`. The existing `ousif/v1/{tenant_id}/{device_id}/{channel}/{direction}` is only an explicit migration input; control messages must not be dual-written.
- The 18-character 2 + 4 + 12 code is a candidate internal key subject to standards-meeting consensus. It does not replace statutory product identifiers, real-name registration numbers or vendor serial numbers.

The blueprint v1.0 Go core, eight built-in adapters, 10k-device concurrency, 99.9% availability and associated P99 metrics remain targets, not acceptance results for this `0.10.0`. D1 / X2 / S4 are confirmed simulated engineering enhancements; S4 does not replace the blueprint's S3-01 formation-performance standards scenario. See `ousif-docs/BLUEPRINT_ALIGNMENT_2026-12-05.md` for the full alignment record.

The CR-012 review package provides versioned mappings, five complete messages, 23 normative cases and an I/O-free reference mapper. `src/topic-migration.js` produces only read-only or control-preview results, prohibits publication and dual writes, and does not change current online routing. See `ousif-docs/CR-012_TOPIC_MIGRATION.md`.

## CR-014 common Device Profile and onboarding integration

- `src/device-profile.js` provides nine catalogs—UAV, UGV, ROBOT_DOG, ROBOT, SERVICE_ROBOT, USV, UUV, INDOOR_ROBOT and INFRA—plus dynamic-parameter validation, Profile generation and SHA-256 content digests. The recommended device path is `/etc/ousif/device-profile.json`.
- `src/onboarding.js` provides tenant-custom types, Profile sessions, online / offline self-checks, failure blocking, simulated-adapter connectivity and S1–S4 role-based scene evidence. Neither a Profile nor its digest is a signature or authorization; a device cannot self-assert trusted status. The public simulator is always marked `SIMULATED_UNTRUSTED`.
- New routes include `GET /onboarding/catalog`, `POST /onboarding/device-types`, `GET|POST /onboarding/sessions` and session-scoped `self-check`, `connectivity` and `scenario-check`, all below `/connector/v1/{tenant}/`.
- Custom types bind only to the generic simulator and reject credential fields such as password, token, secret or private key. Types and onboarding sessions survive SQLite / JSON snapshot recovery.
- See `ousif-docs/DEVICE_PROFILE_ONBOARDING.en.md` for normative fields, Schema and the live-device lifecycle. `test/onboarding.test.js` adds 9 tests.

## CR-015 authorization, offline coordination and risk reduction

- `src/authorization.js` implements `SIMULATED_AUTHORIZATION`, binding device, operator, Profile digest, action allowlist, online anchor, offline window, clock tolerance, revocation cache and boot-scoped nonce. Offline expiry, Profile changes, revocation, replay and excessive roles are denied; reconnection requires a fresh online check.
- Unadapted devices use `CONNECTOR_RELAY` and cannot gain offline eligibility through client parameters. `POST /northbound/tasks` creates a capability plan with `execution_granted=false`; a new model produces only a `REVIEW_REQUIRED` candidate with connection and dispatch disabled.
- Routes include `GET|POST /authorizations`, `POST /authorizations/{id}/verify`, `revoke`, `GET|POST /coordination-domains`, `POST /coordination-domains/{id}/execute` and `GET|POST /model-adapters`.
- The independent risk library in `packages/risk-reduction` (`@ousif/risk-reduction`) is loaded through `src/risk-runtime.js`. `risk/events`, `risk/mitigations`, `insurance/policies`, `coverage/check` and `insurance/claims` bind events, devices, operators and evidence. The only insurer is `SIM-INSURER-01`; no live acceptance or claim decision is produced.
- See `ousif-docs/AUTHORIZATION_RISK_REDUCTION.en.md`. OpenAPI includes every new path; JSON snapshots retain authorization, coordination, risk and anti-replay records, with new tables treated as empty when absent from an old snapshot.

## Insurance platform and lifecycle databases

This capability uses the independent risk-reduction and insurance module `0.2.0-draft.0`.

- `src/insurance-store.js` provides 16 tenant-isolated normalized projection tables for organizations, OEM models, assets, component models/instances, operators, credentials, observations, inspections, maintenance, component actions, service plans, products, partnerships, imports and risk interventions.
- `src/risk-runtime.js` loads both `RiskReductionService` and `InsurancePlatformService`. It resolves `@ousif/risk-reduction` through npm workspaces, so development and images use the same code; `OUSIF_RISK_MODULE` can point at another copy. Authoritative JSON records and SQL projections update in one transaction; projections are rebuilt after snapshot recovery.
- `src/server.js` adds 23 insurance-platform paths and 37 operations, including aggregated `/insurance/platform/bootstrap`. `ousif-protocol-spec/schemas/insurance-platform.schema.json` defines request fields. OpenAPI now contains 65 paths and 89 operations with automated actual-route parity checks.
- Non-PASS inspections can reuse existing RiskEvent, `OUSIF-DEMO-RISK@1.0.0` demonstration assessment and Mitigation. Repeating an inspection returns the existing intervention. There is no live insurer, automatic pricing, underwriting or claim decision, and no automatic device control.
- CSV supports 12 resources and 1–500 rows per batch, with preview before importing unchanged content and explicit `COMPLETED`, `PARTIAL` or `FAILED` results. See `ousif-docs/INSURANCE_PARTICIPANT_GUIDE.en.md` and `ousif-docs/standards/insurance/`.

## Quick verification

Node.js 24 or later is required, with no third-party runtime dependencies. Run the commands below from the repository root; `npm install` only creates the npm workspace links that let the core find the independent risk library in `packages/risk-reduction`.

```bash
npm install       # create the workspace links
npm test          # tests of the core, the independent risk library, the three adapters and the edge agents, including negative paths
npm start         # port 8080 by default; built-in generic simulator only
curl http://localhost:8080/healthz
```

To test only the core, run `npm test --workspace @ousif/connector-core`; it also validates this Chinese-English README pair. The core loads the adapters under `adapters/` through `OUSIF_ADAPTER_PATHS`. For the full development setup:

```bash
npm run console:install
npm run console:dev
```

This starts the core API and adapters and serves the console at `http://localhost:7100/`. The console includes scenario execution, device registration, sample messages, D1 teleoperation, X2 remote guidance, transaction replay, audit search and snapshot export.

## API and contracts

`ousif-protocol-spec` is the authority for the API. `ousif.specVersion` in `package.json` declares the specification version this implementation follows, and the specification is pinned as a dependency by the tag of the same name. `npm test` checks the specification version, checks that every operation in the OpenAPI document matches a route of this service and the other way round, and checks the reference mapping against the CR-012 mapping, messages and cases in the specification. The specification repository never reads this repository's code.

- `GET /healthz`
- `GET|POST /connector/v1/{tenant}/devices`
- `POST /connector/v1/{tenant}/telemetry`
- `GET /connector/v1/{tenant}/adapters`
- `POST /connector/v1/{tenant}/adapters/{adapter}/ingest`
- `GET|POST /connector/v1/{tenant}/tasks`
- `POST /connector/v1/{tenant}/tasks/{transaction}/results`
- `POST /connector/v1/{tenant}/leases`
- `DELETE /connector/v1/{tenant}/leases/{lease}`
- `POST /connector/v1/{tenant}/teleop/sessions`
- `POST /connector/v1/{tenant}/teleop/sessions/{session}/heartbeat`
- `POST /connector/v1/{tenant}/teleop/sessions/{session}/action`
- `POST /connector/v1/{tenant}/teleop/sessions/{session}/stop`
- `DELETE /connector/v1/{tenant}/teleop/sessions/{session}`
- `GET /connector/v1/{tenant}/audit`
- `POST /connector/v1/{tenant}/scenarios/{S1|S2|S3|S4}/run`

Machine-readable definitions are available in [`ousif-protocol-spec/openapi.yaml`](https://github.com/OUSIF-ose/ousif-protocol-spec/blob/main/openapi.yaml), `asyncapi.yaml` and `ousif/v1/ousif_v1.proto`.

## Directory guide

- `src/contract.js`: envelope, enumerations, canonical digests and validation.
- `src/store.js`: SQLite / JSON snapshots, devices, telemetry, transactions, leases, authoritative domain records and audit.
- `src/insurance-store.js`: 16 normalized insurance projection tables, keys, foreign keys, indexes, counts and recovery reconstruction.
- `test/insurance-platform.test.js`: insurance-domain writes, projections, tenant isolation, imports, inspection-risk linkage and persistence recovery.
- `src/adapters.js`: adapter SPI, dynamic loading and generic simulator.
- `src/teleop.js`: in-memory teleoperation sessions, heartbeat lease renewal, action auditing and timeout cleanup.
- `src/circus.js`: simulated X2/D1 connections, virtual work zones and linked circus cues.
- `src/service.js`: authorization boundaries, idempotency, leases, two-phase transactions and scenario orchestration.
- `src/server.js`: HTTP API, security headers, separate rate-limit buckets for ordinary requests and teleoperation heartbeats, and static console hosting.
- `src/topic-migration.js`: CR-012 legacy-topic parsing, registry checks, read-only / control-preview mappings and audit digests, without I/O.
- `scripts/check-bilingual.mjs`: reciprocal-link, identifier and safety-semantics checks for this Chinese-English pair.
- `test/conformance.test.js`: core tests and regressions for real defects.
- `test/topic-migration.test.js`: 22 CR-012 positive, negative, determinism and publication-rejection tests.
- `test/teleop.test.js`: teleoperation admission, sequencing, speed limits, stopping, timeouts and audit tests.
- `test/circus.test.js`: simulated connections, work-zone requirements and cue ordering.
- `test/examples.test.js`: end-to-end tests of the D1/X2 example clients through the real HTTP API.
- `test/snapshot.test.js`: snapshot recovery, corrupted-snapshot rejection and restart persistence.
- `test/read-only-devices.test.js`: registration, online state and refused commands of physical devices.
- `phase1/`: legacy zero-dependency Python simulator retained for comparison; its D0–D3, COMPLETED and other legacy semantics are not the current contract baseline.

## Safety and evidence

`OUSIF_ALLOW_LIVE=false` by default, so real-device registration and real teleoperation are rejected. When it is `true`, `OUSIF_API_KEY` is mandatory, otherwise the service does not start. Physical devices (`simulation=false`) can then be registered, but only read:

- The gate state is always `TECH_IDENTIFIED`; whoever registers the device cannot declare it ready for operation. A `device_id` cannot switch between physical and simulated.
- Commands and control leases for a physical device are always refused with `LIVE_CONTROL_UNAVAILABLE` and audited, `safety.stop` included; teleoperation sessions return `LIVE_TELEOP_DISABLED`. People on site stop the robot.
- A device is online only while its state keeps arriving. Without new state for `OUSIF_LIVE_OFFLINE_AFTER_MS` (15000 ms by default) it is shown as offline.

`simulation=true` only indicates execution through a simulated chain and does not imply vendor compatibility. Vendor-service acceptance, simulated execution and live-device terminal states are recorded separately. Public deployments should also configure `OUSIF_API_KEY`, TLS and appropriate access control; production use requires an independent security review and on-site validation.

D1 teleoperation sessions exist only in memory and heartbeats are not audited. Creation, discrete actions, software stops, timeouts and releases are audited. Ordinary writes use `OUSIF_RATE_LIMIT`; the 20 Hz heartbeat uses the independent `OUSIF_TELEOP_RATE_LIMIT` (default 1800 requests per minute). The teleoperation interface is not a hardware emergency stop. Live deployment requires an independent on-device watchdog and on-site takeover.

`OUSIF_STORAGE_MODE=json-snapshot` supports simulated integration when file-backed SQLite is unavailable and exposes `storage_mode` through `/healthz`. JSON snapshots are not a production database and provide no multi-replica consistency, disaster recovery or high-concurrency transaction guarantee. Production versions should migrate to a validated production store.

## Deployment

The root `Dockerfile` builds the Docker image; see [`deploy/`](../../deploy/README.en.md) for dual-environment deployment. To connect a physical device, see the device manuals in `ousif-docs/devices/`. Primary site: [OUSIF-ose on GitHub](https://github.com/OUSIF-ose); domestic mirror: [ousif on Gitee](https://gitee.com/ousif).
