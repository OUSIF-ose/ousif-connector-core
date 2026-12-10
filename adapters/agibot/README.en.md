# OUSIF Robot Adapter

> OUSIF interface examples for the AgiBot D1 Ultra quadruped and the Lingxi X2 embodied robot. The current delivery contains runnable simulation adapters, schemas, clients, S4 circus choreography and deployment boundaries. No live-device compatibility is claimed.
>
> This is the full English translation of [`README.md`](README.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.

## Current delivery

### D1 Ultra · HighLevel teleoperation and simulated performance

- `src/agibot-d1-ultra.js`: HighLevel semantics, speed limits, state parsing, software stop, work zones and five simulated performance actions.
- `profiles/d1-ultra.json`: candidate SDK versions, conservative project speed limits, on-device behavior and simulated-performance boundaries.
- `interfaces/d1-ultra-teleop.schema.json`: motion-command schema with a 20 Hz heartbeat, 250 ms TTL and no lateral motion.
- `bindings/d1-highlevel.binding.json`: OUSIF semantics and SDK bindings awaiting review; every vendor function name is `null`.
- `examples/d1-edge-agent.example.yaml`: edge agent, network isolation, watchdog and recovery configuration example.
- `examples/d1-teleop-client.mjs`: a complete example that creates a session, stands, sends 40 heartbeats, stops and releases.

The D1 route does not claim official ROS, mapping, navigation, waypoints or automatic charging. LowLevel and unattended operation are not enabled. Jumping, backflips, forward motion, backward motion and circles are simulated performance semantics only in S4; they are not official SDK or live-device capability claims. SDK control ownership, damping and lying down after 3 seconds without SDK data, and the absence of SDK battery protection must be verified through the live-device admission gates.

### Lingxi X2 · Remote guidance and simulated coordination

- `src/agibot-aimrt.js`: low-frequency RPC guidance, narration scheduling, state parsing, simulated site inspection, and linked speech and preset poses.
- `profiles/agibot-x2-boundary.json`: official guide-package / AimDK continuation boundaries and live-device gates.
- `interfaces/x2-remote-guide.schema.json`: request schema for state, guidance, site inspection, narration and preset poses.
- `bindings/x2-remote-guide.binding.json`: candidate semantic bindings; actual RPC paths and methods remain `null`.
- `examples/x2-edge-agent.example.yaml`: Ubuntu 22.04, ROS 2 Humble, candidate networks and takeover configuration.
- `examples/x2-remote-guide-client.mjs`: examples for status, guidance, narration, pause, resume and stop.

X2 uses HTTP JSON RPC only for low-frequency business control and ROS 2 Topics only for on-demand state and events. It does not generate `/cmd_vel`, joint or torque commands. A software stop is not a hardware emergency stop. The hardware emergency stop `L1+R1+Create (创建键)` causes full-body joint power loss and collapse; only trained on-site personnel may rehearse it using the official process and a protection frame.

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

Twenty adapter tests currently pass. The core package `packages/core` provides another 37 tests, including S4 dual-robot coordination and end-to-end validation of both example clients through the real HTTP API. `vendor_path=null`, `vendor_method=null` and `vendor_topic=null` indicate that private RPC, Topic and SDK methods are not guessed.

The same `npm test` command also checks this Chinese-English README pair for reciprocal links, shared identifiers and safety semantics.

## Live-device prerequisites

1. Obtain the exact vendor-delivered model, firmware, SDK / AimDK version and interface documentation. Review function signatures, coordinate frames, units, timeouts and error codes.
2. Complete the site safety review, operator authorization, site clearance, low-battery policy, local watchdog, human takeover and hardware emergency-stop drills.
3. Place SDK / RPC bindings in an edge agent located near the robot; never expose the device SDK or RPC interfaces directly to the public internet.
4. Progress from simulation to shadow / read-only operation, then to short supervised trials in an empty controlled area. Preserve independent evidence and a rollback path at every stage.
5. Live S4 additionally requires review of actual mapping / inspection, work-zone coordinates, action availability, preset-pose IDs, narration content, cue timing and exception stopping. Until that review is complete, only simulation is permitted.
6. Complete deployment and acceptance according to `ousif-docs/D1_ULTRA_TELEOP_DEPLOYMENT.md` and `ousif-docs/X2_REMOTE_GUIDE_DEPLOYMENT.md`; full English versions are available beside those files.

## Public references

- [AgiBot D1 Edu Ultra SDK](https://github.com/AgibotTech/agibot_D1_Edu-Ultra)
- [AgiBot AimDK X2 0.8.2 documentation](https://x2-aimdk.agibot.com/zh-cn/v0.8.2/index.html)
- [AimRT open-source runtime](https://github.com/AimRT/AimRT)
- [Official Lingxi X2 product page](https://www.agibot.com.cn/products/X2)

License: Apache-2.0. Primary site: [OUSIF-ose on GitHub](https://github.com/OUSIF-ose); domestic mirror: [ousif on Gitee](https://gitee.com/ousif).
