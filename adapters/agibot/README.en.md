# OUSIF Robot Adapter

> OUSIF access for the AgiBot D1 Ultra quadruped and the Lingxi X2 embodied robot. There are two parts: simulated adapters for demonstrations and integration tests, and read-only edge agents that bring the state of physical robots into the connector. Neither part makes a physical robot move, and no live-device compatibility is claimed.
>
> This is the full English translation of [`README.md`](README.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.

## Current delivery

### Read-only access of physical robots

- `edge/`: read-only programs for a computer next to the robot. They read the state of the D1 Ultra and the Lingxi X2 and report it; they send no motion. See [`edge/README.en.md`](edge/README.en.md).
- `profiles/d1-ultra.device-profile.json`, `profiles/x2-ultra.device-profile.json`: example Device Profiles for registering a physical robot. The format is defined by `ousif-protocol-spec/schemas/device-profile.schema.json`.
- `bindings/`: OUSIF actions mapped to the official vendor interfaces, each with its source, preconditions and return values. The status is `documented-not-verified-on-robot`: checked against the official documents, not on a robot.

For wiring, SDK installation and the staged tests, see the [device manuals](https://github.com/OUSIF-ose/ousif-docs/tree/main/devices) in `ousif-docs`.

### D1 Ultra · HighLevel teleoperation and simulated performance

- `src/agibot-d1-ultra.js`: HighLevel semantics, speed limits, state parsing, software stop, work zones and five simulated performance actions.
- `profiles/agibot-d1-ultra-boundary.json`: SDK versions, conservative project speed limits, on-device behavior and simulated-performance boundaries.
- `interfaces/d1-ultra-teleop.schema.json`: motion-command schema with a 20 Hz heartbeat, 250 ms TTL and no lateral motion.
- `bindings/d1-highlevel.binding.json`: OUSIF actions mapped to the official HighLevel functions, including the function names that the official manual misspells.
- `examples/d1-teleop-client.mjs`: a complete example that creates a session, stands, sends 40 heartbeats, stops and releases.

The D1 route does not claim official ROS, mapping, navigation, waypoints or automatic charging. LowLevel and unattended operation are not enabled. Jumping, backflips, forward motion, backward motion and circles are simulated performance semantics only in S4; they are not official SDK or live-device capability claims. SDK control ownership, damping and lying down after 3 seconds without SDK data, and the absence of SDK battery protection must be verified through the live-device admission gates.

### Lingxi X2 · Remote guidance and simulated coordination

- `src/agibot-aimrt.js`: low-frequency guidance, narration scheduling, state parsing, simulated site inspection, and linked speech and preset poses.
- `profiles/agibot-x2-boundary.json`: AimDK interface boundaries and live-device gates.
- `interfaces/x2-remote-guide.schema.json`: request schema for state, guidance, site inspection, narration and preset poses.
- `bindings/x2-remote-guide.binding.json`: OUSIF actions mapped to the official AimDK ROS 2 services and topics. The runtime is Ubuntu 22.04 with ROS 2 Humble.
- `examples/x2-remote-guide-client.mjs`: examples for status, guidance, narration, pause, resume and stop.

The official X2 interfaces are ROS 2 services and topics. The simulated adapter creates low-frequency business messages only and never `/cmd_vel`, joint or torque commands. A software stop is not a hardware emergency stop. The hardware emergency stop `L1+R1+Create (创建键)` causes full-body joint power loss and collapse; only trained on-site personnel may rehearse it using the official process and a protection frame.

### S4 · Circus performance

- X2 acts as conductor and D1 as performer. Both simulated adapter connections are established and audited when the scene runs.
- X2 simulates site inspection and generates a circular work zone in `SIMULATION_LOCAL`. D1 must receive the work zone before performing.
- The five actions are jump, backflip, forward, backward and circle. Each group contains X2 speech, an X2 preset pose and a D1 simulated action sharing the same cue ID.
- Each execution creates 18 transactions and finishes with a D1 zero-speed stop; every result is marked as simulation evidence.
- The scene can be triggered from either the console overview or the “Remote Operations Demo” page. The detailed page shows device images, connections, the work zone, the program and the linked cue list.

## Run the examples

```bash
npm test

# After starting the connector with the adapters loaded from the repository root (set OUSIF_ADAPTER_PATHS, then npm start), run separately:
node examples/d1-teleop-client.mjs
node examples/x2-remote-guide-client.mjs
```

S4 can be triggered with `POST /connector/v1/demo/scenarios/S4/run` or through the console button.

The default API is `http://127.0.0.1:8080/connector/v1/demo` and can be changed with `OUSIF_API_ROOT`. The two clients access only the simulated devices `sim-agibot-d1-ultra-01` and `sim-agibot-x2-01`.

The tests cover both simulated adapters and a complete run of both edge agents against a real connector process. The unit tests of the agents and the checks of their files run in `packages/edge`, in the same way for every vendor. The core package `packages/core` also tests S4 dual-robot coordination and both example clients. Messages from the simulated adapters always carry `vendor_path=null`, `vendor_method=null` and `vendor_topic=null`, which means that no vendor interface was called.

The same `npm test` command also checks this Chinese-English README pair for reciprocal links, shared identifiers and safety semantics.

## Live-device prerequisites

For read-only access, follow the device manuals in `ousif-docs`. The conditions below must be met before a physical robot may move; the current code does not support that:

1. Obtain the exact vendor-delivered model, firmware, SDK / AimDK version and interface documentation. Review function signatures, coordinate frames, units, timeouts and error codes.
2. Complete the site safety review, operator authorization, site clearance, low-battery policy, local watchdog, human takeover and hardware emergency-stop drills.
3. Run the program that calls the vendor interfaces on an edge computer next to the robot; never expose the device interfaces directly to the public internet.
4. Progress from simulation to read-only operation, then to short supervised trials in an empty controlled area. Preserve independent evidence and a rollback path at every stage.
5. Live S4 additionally requires review of actual mapping / inspection, work-zone coordinates, action availability, preset-pose IDs, narration content, cue timing and exception stopping. Until that review is complete, only simulation is permitted.
6. Complete deployment and acceptance according to `ousif-docs/D1_ULTRA_TELEOP_DEPLOYMENT.md` and `ousif-docs/X2_REMOTE_GUIDE_DEPLOYMENT.md`; full English versions are available beside those files.

## Public references

- [AgiBot D1 Edu / Ultra SDK](https://github.com/AgibotTech/agibot_D1_Edu-Ultra) and its [web manual](https://agibottech.github.io/agibot_D1_Edu-Ultra/)
- [Official AgiBot AimDK X2 documentation](https://x2-aimdk.agibot.com/zh-cn/latest/index.html)
- [AimRT open-source runtime](https://github.com/AimRT/AimRT)
- [Official Lingxi X2 product page](https://www.agibot.com.cn/products/X2)

License: Apache-2.0. Primary site: [OUSIF-ose on GitHub](https://github.com/OUSIF-ose); domestic mirror: [ousif on Gitee](https://gitee.com/ousif).
