# Read-only edge agents: the shared part

> An edge agent runs on a computer next to a device, reads its state and reports it to the connector. It opens no port, accepts no command and sends no motion.
>
> This is the part that every vendor uses. The reader of each model is in `adapters/<vendor>/edge/`.

For wiring, the vendor SDK and the test stages, follow the [device manuals](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/README.en.md) in `ousif-docs`. This page covers the programs only.

| File | Purpose |
| --- | --- |
| `ousif_edge.py` | Configuration, registration, reporting, recovery and the check of the state. Python standard library only, Python 3.10 or later |
| `device-state.schema.json` | The common state fields: every vendor uses the same names, units and meanings |
| `binding.schema.json` | The format of the interface binding files |
| `testing.py` | A base class and a stand-in connector for tests |
| `scripts/new-adapter.mjs` | Creates a set of files that runs, for a new vendor or a new model |

## Connect a new vendor or a new model

```bash
npm run new-adapter -- acme r2      # vendor acme, model r2
```

It copies [`adapters/example`](../../adapters/example/README.en.md) to `adapters/acme/`: a Device Profile, an interface binding, a reader, a configuration and tests, which run with a stand-in for the SDK. Everything to fill in is marked `TODO`, and `npm test` passes only when nothing is left. The connector needs no new code: a model without an adapter of its own uses `ousif-edge-readonly` as `adapter_id`.

For every step, see [Connect a new vendor or model](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/new-device.en.md).

## How to write a reader

Subclass `Reader` and provide the following. [`rover_readonly.py`](../../adapters/example/edge/rover_readonly.py) is an example.

| Name | Required | Purpose |
| --- | --- | --- |
| `profile_id` | yes | The same as `profile_id` in the Device Profile, starting with the vendor. The agent refuses to start with another Profile |
| `source` | yes | The vendor interface that the values come from; part of every report |
| `connect()` | yes | Connects to the device. Raises `ConfigError` for a wrong setting and `DeviceLost` if the device does not answer |
| `read()` | yes | Returns the current state. Raises `DeviceLost` if there is none; never returns old values or 0 instead |
| `close()` | no | Disconnects at the end |
| `adapter_id` | no | `ousif-edge-readonly` by default. A model with an adapter of its own uses the ID of that adapter |
| `reconnect` | no | With `True` the agent connects again after a loss. Not needed if the SDK reconnects by itself |
| `confirm` | no | For a device that reacts to being connected: a person on site must add the given argument, and the agent never reconnects |

`ReadOnly(sdk_object, function_names)` wraps the SDK object of the vendor. Only the listed reading functions can be called; any other raises an error.

## Run

```bash
export OUSIF_API_KEY=key-of-the-lab-connector      # never in the configuration file

# Read once, without the connector; also checks names, units and the Profile
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once

# Report continuously and keep every sample as a test record; stop with Ctrl+C
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --record rover.jsonl
```

`--samples 3` ends the program after three reports. Relative paths in a configuration start at the folder of the configuration file.

| Exit code | Meaning |
| --- | --- |
| 0 | Ended normally |
| 1 | `--samples` was given and not one sample arrived |
| 2 | The configuration, the Profile or the environment is wrong; the message says what to change |
| 3 | No connection to the device |

When the device cannot be read, the program does not repeat old values; after 15 seconds without a new state the connector shows the device as offline.

## Tests

```bash
npm test --workspace @ousif/edge
```

This checks the shared part and **every vendor**: it runs their unit tests and checks the format of the Profiles, bindings and configurations. Every state name must be in the common list or start with the name of the vendor, and no `TODO` may be left. At the end the example device goes the whole way with a real connector process: registration, reports and refused commands. A new vendor folder in `adapters/` is checked automatically.

The [Chinese document](README.md) is the working source of truth; both language versions must be updated in the same change.
