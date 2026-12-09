# OUSIF Deployment Manifests

> Container deployment baselines for the OUSIF connector draft on a local machine, Tencent Cloud Lighthouse and Synology NAS.
>
> This is the full English translation of [`README.md`](README.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.

Version `0.9.0-draft.0` provides a single-node integration environment with Node.js 24 and a prebuilt React console, including simulated D1 Ultra teleoperation, Lingxi X2 remote guidance and the S4 dual-robot circus. Cloud and NAS deployments default to in-memory SQL with JSON snapshots and report `storage_mode=json-snapshot` through `/healthz`; local SQLite WAL is available. Snapshot mode is for simulated integration only and provides no production-grade transactions, concurrent writes or high availability. Kubernetes, EMQX, PostgreSQL, sidecar sandboxes, multiple replicas and 10k-device load testing are future migration goals, not accepted capabilities in this version.

## Repository layout

Place these repositories under the same parent directory:

- `ousif-connector-core`
- `ousif-console`
- `ousif-adapter-dji`
- `ousif-adapter-ugv`
- `ousif-adapter-robot`
- `ousif-risk-reduction`
- `ousif-manifests`

Complete `npm ci` and `npm run build` for the console on the development machine. Cloud and NAS hosts need only Docker; Node.js is not required on them.

## Build and start

```bash
cd ousif-manifests
bash build-local.sh
docker compose -f compose.dev.yml up -d --build
```

`build-local.sh` copies the core, console, four adapters and the risk library's **complete `src/`** into `vendor/risk-reduction/`, including `index.js` and `insurance-platform.js`. It checks every module's syntax and dynamically imports both `RiskReductionService` and `InsurancePlatformService`; a missing file or export stops packaging. `smoke-adapters.mjs` dynamically imports every **packaged adapter**, verifies `live=false` and runs health checks. The D1 file `agibot-d1-ultra.js` must be present; testing only the source tree is not enough to catch an omitted adapter.

Older Synology Container Manager versions can use the equivalent `/usr/local/bin/docker-compose -f compose.dev.yml up -d --build`. For an offline upgrade, run `docker load` followed by `--no-build`.

Containers run as a non-root user, drop all capabilities, enable `no-new-privileges` and persist simulated data in `/app/data`. `OUSIF_ALLOW_LIVE=false` fixes the environment to simulation.

## Heartbeat and ordinary-request rate limits

Ordinary reads and writes use `OUSIF_RATE_LIMIT`; the D1 20 Hz heartbeat uses the independent `OUSIF_TELEOP_RATE_LIMIT`, currently 1800 requests per minute by default:

```dotenv
OUSIF_RATE_LIMIT=600
OUSIF_TELEOP_RATE_LIMIT=1800
```

Do not merge all write requests back into a single 600-per-minute limit, or sustained teleoperation heartbeats will incorrectly trigger 429 responses. Teleoperation sessions are held in memory and become invalid after a process restart. Real devices also require an independent edge watchdog; a cloud timer is not sufficient.

## Ports and reverse proxy

The defaults are `OUSIF_BIND_HOST=127.0.0.1` and `OUSIF_BIND_PORT=18080`, allowing only the host's Nginx loopback proxy. On Tencent Cloud, include the location content from `nginx/ousif-lab.conf.example` in the existing site's server block. The public entry point is `/ousif-lab/`; the original home page is not replaced.

For LAN debugging on the NAS, set in `.env`:

```dotenv
OUSIF_BIND_HOST=0.0.0.0
OUSIF_BIND_PORT=18080
OUSIF_TELEOP_RATE_LIMIT=1800
```

Then use the existing LAN entry point. Expose it only on trusted LANs; public exposure requires separate TLS, access control and a security review.

`OUSIF_API_KEY` can protect the northbound API. When configured, callers must send `X-API-Key`. The public page has no built-in account system, so the public cloud simulator must not contain sensitive or real device data.

## Verification and rollback

```bash
curl --fail http://127.0.0.1:18080/healthz
curl --fail http://127.0.0.1:18080/connector/v1/demo/system
curl --fail http://127.0.0.1:18080/connector/v1/demo/adapters
curl --fail http://127.0.0.1:18080/connector/v1/demo/onboarding/catalog
curl --fail http://127.0.0.1:18080/connector/v1/demo/insurance/platform/catalog
curl --fail http://127.0.0.1:18080/connector/v1/demo/insurance/platform/bootstrap
```

Verify version `0.9.0-draft.0`, confirm that `agibot-d1-ultra` and `agibot-aimrt` are loaded with `live=false`, and check that the onboarding catalog contains nine device classes and the Profile version. The insurance catalog must report risk module `0.2.0-draft.0`, 16 collections, 12 import resources and no live insurer; bootstrap returns the full workspace in one request. In the console, run the insurance organization → asset → inspection → risk-linkage → maintenance → service → simulated insurance-material chain, the existing six-step onboarding flow, D1 create/stand/stop/release and X2 guidance. Then inspect audit, the asset dossier and post-restart readback.

Before upgrading, back up the volume mapped to `/app/data` and the current Nginx configuration. Preflight the new version on independent port 18081 before switching the proxy. For rollback, restore the previous image `ousif-connector:0.8.0-draft.0` and its configuration. Never overwrite another environment with a force push, unverified image or development test database.

## Device-specific guides

- `ousif-docs/DEVICE_PROFILE_ONBOARDING.en.md`: CR-014 common Profile, device self-checks, dynamic parameters, visual integration and the six-stage live-device lifecycle.
- `ousif-docs/D1_ULTRA_TELEOP_DEPLOYMENT.en.md`: HighLevel boundary, heartbeat, cloud/NAS deployment, live-device gates and recovery.
- `ousif-docs/X2_REMOTE_GUIDE_DEPLOYMENT.en.md`: low-frequency RPC, guide/narration, cloud/NAS deployment, takeover and rollback.

License: Apache-2.0. Primary site: [OUSIF-ose on GitHub](https://github.com/OUSIF-ose); domestic mirror: [ousif on Gitee](https://gitee.com/ousif).
