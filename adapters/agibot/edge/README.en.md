# Read-only edge agents

> Programs for a computer next to the robot. They read the state through the vendor SDK and report it to the connector. They open no port, accept no command and send no motion.

For wiring, the vendor SDK and the test steps, follow the device manuals in `ousif-docs`: [D1 Ultra](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/agibot-d1-ultra.en.md) and [Lingxi X2](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/agibot-x2.en.md). This page covers the programs only.

**Current state**: tested automatically with a simulated SDK and a simulated ROS 2; the D1 agent has also loaded and called the library of the official SDK 0.2.7. **Neither program has run on a physical robot yet.**

| File | Purpose |
| --- | --- |
| `d1_readonly.py` | D1 Ultra: calls 7 connection and read functions of the official HighLevel API; no other function can be reached |
| `x2_readonly.py` | Lingxi X2: subscribes to 3 ROS 2 state topics, publishes nothing and calls no service |
| `ousif_edge.py` | Shared configuration, reporting and recovery; Python standard library only |
| `config/*.example.json` | Example configurations |
| `systemd/ousif-edge-x2.service.example` | Example service for the X2. The D1 has none on purpose, see the warning below |
| `../profiles/*.device-profile.json` | Example Device Profiles, used to register the device |

> [!WARNING]
> As soon as the SDK connects to the D1, the remote controller loses control, even if only state is read. About 3 seconds after the program ends, the robot goes into damping and lies down. So let the robot lie on the floor and clear 1 meter around it first; then a person on site starts the program by hand with `--robot-is-lying-down`.

## Run

```bash
export OUSIF_API_KEY=key-of-the-lab-connector      # never in the configuration file

# Read once, without the connector
python3 d1_readonly.py --config /etc/ousif/d1-ultra.json --robot-is-lying-down --once
python3 x2_readonly.py --config /etc/ousif/x2-ultra.json --once

# Report continuously and keep every sample as a test record; stop with Ctrl+C
python3 d1_readonly.py --config /etc/ousif/d1-ultra.json --robot-is-lying-down --record d1.jsonl
python3 x2_readonly.py --config /etc/ousif/x2-ultra.json --record x2.jsonl
```

| Exit code | Meaning |
| --- | --- |
| 0 | Ended normally |
| 1 | `--samples` was given and not one sample arrived |
| 2 | The configuration, the Profile or the environment is wrong; the message says what to change |
| 3 | No connection to the device |

When the device cannot be read, the program does not repeat old values; after 15 seconds without a new state the connector shows the device as offline.

## Tests

```bash
python3 -m unittest discover -s adapters/agibot/edge/test     # the agents only
npm test --workspace @ousif/adapter-agibot                    # also against a real connector process
```

The [Chinese document](README.md) is the working source of truth; both language versions must be updated in the same change.
