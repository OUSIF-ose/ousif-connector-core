# OUSIF Connector

> Reference implementation of the OUSIF connector: the core, the risk-reduction library, adapters, the console and deployment manifests live in one repository and are tested, built and released together.
>
> This is the full English translation of [`README.md`](README.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.

The current version is `0.9.0-draft.0`, a single-node Node.js engineering draft. It connects only to simulated devices and does not connect to or control real devices.

## Layout

| Path | Contents | Former repository |
| --- | --- | --- |
| `packages/core` | Connector core: unified envelope, control leases, device Profiles, authorization, insurance-platform storage and HTTP API | ousif-connector-core |
| `packages/risk-reduction` | Independent risk-reduction library and insurance collaboration logic (`@ousif/risk-reduction`) | ousif-risk-reduction |
| `adapters/dji-cloud` | DJI Cloud read-only mapping demo (`@ousif/adapter-dji-cloud`) | ousif-adapter-dji |
| `adapters/delivery-workflow` | Meituan delivery workflow boundary adapter (`@ousif/adapter-delivery-workflow`) | ousif-adapter-ugv |
| `adapters/agibot` | Simulated adapters for AgiBot Lingxi X2 and D1 Ultra (`@ousif/adapter-agibot`) | ousif-adapter-robot |
| `apps/console` | React console | ousif-console |
| `deploy` | Compose, Nginx example, smoke checks and deployment guide | ousif-manifests |
| `legacy/phase1` | Early Python historical simulator, kept for reference only | `phase1/` of ousif-connector-core |

Each directory keeps the full commit history of its former repository.

## Quick start

Node.js 24 or later is required.

```bash
npm install            # create the npm workspace links; there are no third-party runtime dependencies
npm test               # every test: core 80, risk library 17, adapters 27, plus bilingual document checks
npm run test:adapters  # load each of the 4 adapter files and run its health check
npm start              # start the connector core on port 8080 by default
```

Console development: run `npm run console:install`, then `npm run console:dev`, and open `http://localhost:7100/`.

## Build and deploy

```bash
docker build -t ousif-connector:0.9.0-draft.0 .
docker compose -f deploy/compose.dev.yml up -d
```

See [deploy/README.en.md](deploy/README.en.md).

## Related repositories

- [ousif-protocol-spec](https://github.com/OUSIF-ose/ousif-protocol-spec): machine-readable contracts
- [ousif-conformance-suite](https://github.com/OUSIF-ose/ousif-conformance-suite): conformance tests
- [ousif-docs](https://github.com/OUSIF-ose/ousif-docs): standards drafts, release notes and device manuals

## License

Apache-2.0; see [LICENSE](LICENSE). Primary site: [OUSIF-ose on GitHub](https://github.com/OUSIF-ose); domestic mirror: [ousif on Gitee](https://gitee.com/ousif).
