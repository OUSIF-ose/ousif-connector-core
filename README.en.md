# OUSIF Connector

[![CI](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ci.yml)
[![ROS 2](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ros2.yml/badge.svg?branch=main)](https://github.com/OUSIF-ose/ousif-connector-core/actions/workflows/ros2.yml)
[![Release](https://img.shields.io/github/v/release/OUSIF-ose/ousif-connector-core?label=release)](https://github.com/OUSIF-ose/ousif-connector-core/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

> Reference implementation of the OUSIF connector: the core, the risk-reduction library, adapters, the console and deployment manifests live in one repository and are tested, built and released together.
>
> This is the full English translation of [`README.md`](README.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.

The current version is `0.10.0`, a single-node Node.js reference implementation. Public deployments connect only to simulated devices. In a lab, physical devices of any vendor can be connected read-only through an edge agent, without a change to the connector. Readers exist for the AgiBot D1 Ultra and Lingxi X2 so far; devices that speak MAVLink, VDA 5050 or the standard ROS 2 messages have generic readers, which have not been used with a physical device yet. The connector never sends a command to a physical device, not even a software stop.

## Layout

| Path | Contents | Former repository |
| --- | --- | --- |
| `packages/core` | Connector core: unified envelope, control leases, device Profiles, authorization, insurance-platform storage and HTTP API | ousif-connector-core |
| `packages/risk-reduction` | Independent risk-reduction library and insurance collaboration logic (`@ousif/risk-reduction`) | ousif-risk-reduction |
| `packages/edge` | What read-only access of physical devices shares across all vendors: the installable Python package `ousif-edge` with the edge agent, the common state fields, the checks and the command for a new vendor, generic read-only readers for MAVLink, VDA 5050 and ROS 2, and an example vendor for rehearsals (`@ousif/edge`) | — |
| `adapters/dji-cloud` | DJI Cloud read-only mapping demo (`@ousif/adapter-dji-cloud`) | ousif-adapter-dji |
| `adapters/delivery-workflow` | Meituan delivery workflow boundary adapter (`@ousif/adapter-delivery-workflow`) | ousif-adapter-ugv |
| `adapters/agibot` | AgiBot Lingxi X2 and D1 Ultra: simulated adapters, and programs (`edge/`) that read the state of physical robots (`@ousif/adapter-agibot`) | ousif-adapter-robot |
| `apps/console` | React console | ousif-console |
| `deploy` | Compose (integration and physical-robot lab), Nginx example, smoke checks and deployment guide | ousif-manifests |
| `legacy/phase1` | Early Python historical simulator, kept for reference only | `phase1/` of ousif-connector-core |

Each directory keeps the full commit history of its former repository.

## Quick start

Node.js 24 or later is required.

```bash
npm install            # create the npm workspace links; there are no third-party runtime dependencies
npm test               # every test: core, risk library, adapters and edge agents, plus bilingual document checks
npm run test:adapters  # load each of the 4 adapter files and run its health check
npm start              # start the connector core on port 8080 by default
npm run new-adapter -- acme r2  # create a set of files that runs, for model r2 of the new vendor acme
npm run edge -- check           # check the adapter files of every vendor; the same as ousif-edge check after installing ousif-edge
```

Console development: run `npm run console:install`, then `npm run console:dev`, and open `http://localhost:7100/`.

## Build and deploy

```bash
docker build -t ousif-connector:0.10.0 .
docker compose -f deploy/compose.dev.yml up -d
```

See [deploy/README.en.md](deploy/README.en.md). To connect a physical device, or to adapt one of a new vendor, start with the [device manuals](https://github.com/OUSIF-ose/ousif-docs/tree/main/devices) in `ousif-docs`.

## Versions and releases

`package.json` is the only source of version numbers. `ousif.specVersion` and `ousif.conformanceVersion` in `packages/core/package.json` declare the specification and conformance-suite versions that this version follows.

To release, merge a pull request that updates the version and adds the release notes `releases/vX.Y.Z.md`; an Owner then runs the `Release` workflow on `main` from the Actions tab (or pushes the tag `vX.Y.Z`). `release.yml` checks the version, reruns all tests, the console build and the image build, and runs every case of the declared conformance-suite version against the image; only if they all pass does it create the tag and a GitHub Release, with the conformance report and the package of the edge agent (`ousif-edge`, a file ending in `.whl`) attached. Pushing the image to the GitHub container registry and publishing the package to PyPI are off by default; they run once an Owner sets the repository variables `OUSIF_PUBLISH_IMAGE` and `OUSIF_PUBLISH_PYPI` to `true`. Notes for each version are in [Releases](https://github.com/OUSIF-ose/ousif-connector-core/releases) and the `releases/` directory.

## Related repositories

- [ousif-protocol-spec](https://github.com/OUSIF-ose/ousif-protocol-spec): machine-readable contracts
- [ousif-conformance-suite](https://github.com/OUSIF-ose/ousif-conformance-suite): conformance tests
- [ousif-docs](https://github.com/OUSIF-ose/ousif-docs): standards drafts, release notes and device manuals

## License

Apache-2.0; see [LICENSE](LICENSE). Primary site: [OUSIF-ose on GitHub](https://github.com/OUSIF-ose); domestic mirror: [ousif on Gitee](https://gitee.com/ousif).
