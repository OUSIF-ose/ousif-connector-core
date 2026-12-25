# ousif-edge: the read-only edge agent

> An edge agent runs on a computer next to a device, reads its state and reports it to the connector. It opens no port, accepts no command and sends no motion.
>
> This is the Python package that every vendor uses. The reader of each model is written by its vendor and can live in `adapters/<vendor>/` of this repository or in a repository of the vendor.

For wiring, the vendor SDK and the test stages, follow the [device manuals](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/README.en.md) in `ousif-docs`. This page covers the programs only.

## Install

Python 3.10 or later. At run time the package uses the Python standard library only, so once it is installed, a lab computer needs no internet.

```bash
pip install "git+https://github.com/OUSIF-ose/ousif-connector-core.git#subdirectory=packages/edge"
ousif-edge --version
```

For a computer without internet: the release workflow attaches the package (a file ending in `.whl`) to every version in [Releases](https://github.com/OUSIF-ose/ousif-connector-core/releases); 0.10.0 and earlier versions have none. Download it, copy it over and install it with `pip install` and the file name.

Inside this repository: `npm run edge -- check` needs no installation; it runs the code of the checkout and does what `ousif-edge check` does. To run a reader directly, run `pip install -e packages/edge` in the root of the repository first: it installs the code of the checkout, and every change takes effect at once.

## Commands

| Command | Purpose |
| --- | --- |
| `ousif-edge new` | Creates `adapters/<vendor>/` for a new vendor or a new model: a Device Profile, an interface binding, a reader, a configuration and tests, which run with a stand-in for the device. `--interface` says which kind of interface the device has. Existing files are never overwritten |
| `ousif-edge example` | Creates the complete example vendor in `adapters/example/`. Without a robot, rehearse the whole way with it |
| `ousif-edge check` | Checks every vendor: runs the tests; checks the format of the Profiles, bindings and configurations; every state name must be in the common list or start with the name of the vendor; lists every `TODO` that is still open. Returns 0 when everything fits and 1 when something has to change |

All three work in `adapters/` of the current folder; `--dir` names another folder. `--help` lists every argument.

## Connect a new vendor or a new model

```bash
mkdir acme-ousif && cd acme-ousif    # any folder, for example a repository of the vendor
ousif-edge new acme r2               # vendor acme, model r2
python3 adapters/acme/edge/r2_readonly.py --config adapters/acme/edge/config/r2.example.json --once
ousif-edge check                     # lists what is still to fill in
```

The files are copied from the [example vendor](https://github.com/OUSIF-ose/ousif-connector-core/tree/main/packages/edge/ousif_edge/templates/adapters/example), with every name replaced. What each device needs for itself is marked `TODO`; `ousif-edge check` passes, and a device can be registered, only when nothing is left.

- The connector needs no new code: a model without an adapter of its own uses `ousif-edge-readonly` as `adapter_id`.
- The vendor SDK stays with the vendor: the reader loads it on the vendor's own computer, and the configuration file says where it is.
- To contribute the files to this repository, run `npm run new-adapter -- acme r2` in it and open a pull request.

For every step, see [Connect a new vendor or model](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/new-device.en.md).

## Which interface the device has

A device that speaks a standard protocol needs no reading code: the reader that is created is a few lines long, and the rest is in the configuration file. The three generic readers only listen; their modules contain no code that could send a command to a device.

```bash
ousif-edge new acme x1 --interface mavlink
ousif-edge new acme t100 --interface vda5050
ousif-edge new acme m1 --interface ros2
```

| `--interface` | For | What the reader does | To fill in | How far it is verified |
| --- | --- | --- | --- | --- |
| `sdk` (the default) | A device with an SDK of its vendor | A reader class is created; you write `connect()` and `read()` | Where the SDK is, the address of the device | By the tests of each model |
| `mavlink` | Flight controllers with ArduPilot or PX4, and any other device that sends MAVLink telemetry | Receives the forwarded telemetry; sends no heartbeat, no request and no command | `listen`, `system_id`, `modes` | Decodes frames that pymavlink, the reference implementation, encoded to the same values, and pymavlink reads the frames of the stand-in; not yet used with a flight controller |
| `vda5050` | Mobile robots and AGVs that follow VDA 5050 2.x or 3.x | Subscribes to `state`, `connection` and `visualization` of one vehicle at its MQTT broker; publishes nothing | `broker`, `topic` | The messages of the stand-in pass the official JSON schemas; in the tests the subscriber connects to a real MQTT broker, aedes; not yet used with a vehicle |
| `ros2` | ROS 2 robots that publish the standard messages | One node that only subscribes: battery, odometry, position fix, joints, diagnostics and emergency stop | `topics`, and `joints` if needed | Has read a robot made of a node in a real ROS 2 environment, and CI repeats that test in Humble and Jazzy; not yet used with a physical robot |

- In the configuration that is created, `simulate` is `true`: the reader does not connect to a device but starts the stand-in of the package, so it runs and can be tested at once. Every state that it then reports carries the warning `SIMULATED_SOURCE`, and the reader says so when it starts. Set it to `false` in the configuration for the physical device.
- If the MQTT broker asks for a user name and a password, they come from the environment variables `OUSIF_MQTT_USERNAME` and `OUSIF_MQTT_PASSWORD`, never from the configuration file. For a broker with a certificate of its own authority, `tls_ca` names the certificate file.
- `ros2` needs ROS 2 on the lab computer; `source` its `setup.bash` first. The other two use the Python standard library only.
- States that the protocol does not carry are added in `vendor_state()` of the reader class that was created; their names start with the vendor.

## How to write a reader

For a device with an SDK of its own, subclass `Reader` and provide the following. [`rover_readonly.py`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/ousif_edge/templates/adapters/example/edge/rover_readonly.py) is an example.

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
| `simulated` | no | Set it to `True` in `connect()` when the values come from a stand-in for the SDK; the agent then adds the warning `SIMULATED_SOURCE` to every state |

`ReadOnly(sdk_object, function_names)` wraps the SDK object of the vendor. Only the listed reading functions can be called; any other raises an error.

## Run

```bash
ousif-edge example                          # creates adapters/example/ in the current folder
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

## What is in the package

| File | Purpose |
| --- | --- |
| `ousif_edge/__init__.py` | The edge agent: configuration, registration, reporting, recovery and the check of the state |
| `ousif_edge/cli.py` | The command line `ousif-edge` |
| `ousif_edge/scaffold.py` | Creates the files of a new vendor or a new model |
| `ousif_edge/checks.py` | The checks before a device is registered |
| `ousif_edge/schema.py` | Checks files against the format definitions, without a third-party library |
| `ousif_edge/schemas/device-state.schema.json` | The common state fields: every vendor uses the same names, units and meanings |
| `ousif_edge/schemas/binding.schema.json` | The format of the interface binding files |
| `ousif_edge/schemas/device-profile.schema.json` | The format of a Device Profile, the same file as in the specification version that this repository uses |
| `ousif_edge/protocols/` | The three generic readers: `mavlink.py`, `vda5050.py`, `ros2.py` |
| `ousif_edge/sim/` | Stand-ins for devices, used when `simulate` is `true` in the configuration: a flight controller, an MQTT broker with a vehicle, a ROS 2 robot |
| `ousif_edge/testing.py` | A base class and a stand-in connector for tests |
| `ousif_edge/templates/adapters/example/` | The example vendor: one model for each kind of interface, for rehearsals and as the template for a new vendor |
| `pyproject.toml` | Packaging. The version is in `ousif_edge/__init__.py` and equals the one in `package.json` |

## Tests

```bash
npm test --workspace @ousif/edge
```

The ROS 2 reader has a further set of tests that only run on a computer with ROS 2: `source` the `setup.bash` of ROS 2, then run `python3 -m unittest packages/edge/test/test_ros2_real.py`. It starts a real ROS 2 node in place of a robot.

The command above runs the tests of the package and then checks **every vendor** of this repository and the example vendor with `ousif-edge check`; it also checks that the format validator gives the verdicts of Ajv. At the end each of the four models of the example vendor goes the whole way with a real connector process: registration, reports and refused commands. A new vendor folder in `adapters/` is checked automatically. CI also builds the package, installs it into a fresh environment and runs each of the three commands above.

The [Chinese document](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.md) is the working source of truth; both language versions must be updated in the same change.
