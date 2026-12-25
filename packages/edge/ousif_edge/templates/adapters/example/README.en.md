# Example vendor

> Four devices that do not exist, one for each kind of interface. They have two uses. Without a robot, rehearse the whole way with them; for a new vendor, use them as the template.

It is installed with [`ousif-edge`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.en.md); `ousif-edge example` copies these files to `adapters/example/` in the current folder.

| Model | Device | Interface | Stand-in for the device |
| --- | --- | --- | --- |
| `rover` | Example Rover | An SDK of the vendor | `edge/fake_sdk/example_sdk.py` |
| `drone` | Example Drone | MAVLink telemetry | The flight controller stand-in of `ousif-edge` |
| `agv` | Example AGV | VDA 5050 | The MQTT broker and vehicle stand-in of `ousif-edge` |
| `helper` | Example Helper | Standard ROS 2 messages | The ROS 2 stand-in of `ousif-edge`; no ROS 2 installation is needed |

Every model has the same five files, shown here for `rover`:

| File | Content |
| --- | --- |
| `profiles/rover.device-profile.json` | Device Profile: ID and model of one device, what can be read from it and how to stop it on site |
| `bindings/rover.binding.json` | Interface binding: which vendor interface provides each common state field and OUSIF action |
| `edge/rover_readonly.py` | Reader: gets the state from the vendor interface and converts it to the common units |
| `edge/config/rover.example.json` | Edge agent configuration: the device address, the reporting interval and the settings of the reader |
| `edge/test/test_rover.py` | Tests of the reader |

## Rehearse

This needs neither a robot nor a connector. The commands are the same for the four models, apart from the names:

```bash
ousif-edge example
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once
python3 adapters/example/edge/drone_readonly.py --config adapters/example/edge/config/drone.example.json --once
ousif-edge check --vendor example
```

The values come from stand-ins, so every state carries the warning `SIMULATED_SOURCE`. To rehearse with the connector and the console, see section 6 of [Prepare the lab computer](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/lab-setup.en.md).

## Use it as the template

Do not copy the folder by hand; a command does it. `--interface` decides which model is the template; without it, that is `sdk`:

```bash
ousif-edge new acme r2
ousif-edge new acme x1 --interface mavlink
```

It replaces every name and turns the facts that each device needs for itself into `TODO`. See [`ousif-edge`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.en.md).

The [Chinese document](README.md) is the working source of truth; both language versions must be updated in the same change.
