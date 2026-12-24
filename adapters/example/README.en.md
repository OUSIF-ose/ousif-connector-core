# Example vendor

> A device that does not exist: the Example Rover. It has two uses. Without a robot, rehearse the whole way with it; for a new vendor, use it as the template.

| File | Content |
| --- | --- |
| `profiles/rover.device-profile.json` | Device Profile: ID and model of one device, what can be read from it and how to stop it on site |
| `bindings/rover.binding.json` | Interface binding: which vendor interface provides each common state field and OUSIF action |
| `edge/rover_readonly.py` | Reader: gets the state from the vendor SDK and converts it to the common units |
| `edge/config/rover.example.json` | Edge agent configuration: where the SDK is, the device address and the reporting interval |
| `edge/fake_sdk/example_sdk.py` | Stands in for the vendor SDK in rehearsals and tests |
| `edge/test/test_rover.py` | Tests of the reader |

## Rehearse

Run this in the root of the repository. It needs neither a robot nor a connector:

```bash
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once
```

To rehearse with the connector and the console, see section 6 of [Prepare the lab computer](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/lab-setup.en.md).

## Use it as the template

Do not copy the folder by hand; this command does it:

```bash
npm run new-adapter -- acme r2
```

It replaces every name and turns the facts that each device needs for itself into `TODO`. See [`packages/edge`](../../packages/edge/README.en.md).

The [Chinese document](README.md) is the working source of truth; both language versions must be updated in the same change.
