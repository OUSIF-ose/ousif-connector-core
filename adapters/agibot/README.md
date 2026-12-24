# OUSIF Robot Adapter

> 智元 D1 Ultra 四足机器人与灵犀 X2 具身机器人的 OUSIF 接入。包含两部分：模拟适配器（演示和联调用），以及只读边缘代理（把真机状态接进连接器）。两部分都不会让真机动作，也不声明实机兼容。

## 当前交付

### 真机只读接入

- `edge/`：运行在机器人旁边电脑上的只读程序，读取 D1 Ultra 和灵犀 X2 的状态并上报，不发送任何动作。用法见 [`edge/README.md`](edge/README.md)。
- `profiles/d1-ultra.device-profile.json`、`profiles/x2-ultra.device-profile.json`：登记真机用的设备 Profile 示例，格式由 `ousif-protocol-spec/schemas/device-profile.schema.json` 定义。
- `bindings/`：OUSIF 动作与厂商官方接口的对照，每条都写明来源、前置条件和返回值。状态为 `documented-not-verified-on-robot`，即只核对过官方资料，还没有在机器人上验证。

接线、装 SDK 和分阶段测试，见 `ousif-docs` 的[设备接入手册](https://github.com/OUSIF-ose/ousif-docs/tree/main/devices)。

### D1 Ultra · HighLevel 远遥与模拟表演

- `src/agibot-d1-ultra.js`：HighLevel 语义、限速、状态解析、软件停止、作业围栏与五类模拟表演动作。
- `profiles/agibot-d1-ultra-boundary.json`：SDK 版本、项目保守限速、本体行为和模拟表演边界。
- `interfaces/d1-ultra-teleop.schema.json`：20 Hz、250 ms TTL、无横移的运动指令 Schema。
- `bindings/d1-highlevel.binding.json`：OUSIF 动作与官方 HighLevel 函数的对照；官方手册里写错的函数名也列在其中。
- `examples/d1-teleop-client.mjs`：建会话、站立、40 次心跳、停止和释放的完整示例。

D1 路线不声明官方 ROS、建图、导航、航点或自动回充；不启用 LowLevel 或无人值守。跳跃、后空翻、向前、向后和转圈仅在 S4 中作为模拟表演语义，不构成官方 SDK 或实机能力声明。SDK 运行控制权、3 秒无数据阻尼趴下和 SDK 无电池保护必须在实机门禁中验证。

### 灵犀 X2 · 远程导览与模拟指挥

- `src/agibot-aimrt.js`：低频导览、讲解调度、状态解析、模拟场地探查、语音与预设姿势联动。
- `profiles/agibot-x2-boundary.json`：AimDK 接口边界和实机门禁。
- `interfaces/x2-remote-guide.schema.json`：状态、导览、场地探查、讲解与预设姿势请求 Schema。
- `bindings/x2-remote-guide.binding.json`：OUSIF 动作与 AimDK 官方 ROS 2 服务、话题的对照。运行环境为 Ubuntu 22.04 和 ROS 2 Humble。
- `examples/x2-remote-guide-client.mjs`：状态、导览、讲解、暂停、继续和停止示例。

X2 的官方接口是 ROS 2 服务和话题。模拟适配器只生成低频业务消息，不生成 `/cmd_vel`、关节或力矩指令。软件停止不等于硬件急停。真实急停 `L1+R1+创建键` 会导致全身卸力瘫倒，必须由受训现场人员按官方流程和保护架要求演练。

### S4 · 马戏表演

- X2 为指挥者，D1 为表演者；执行时分别建立模拟适配器连接并写审计。
- X2 模拟探查场地并生成 `SIMULATION_LOCAL` 圆形作业围栏，D1 必须先接收围栏才能执行表演。
- 五组动作依次为跳跃、后空翻、向前、向后、绕着转圈；每组包含相同 cue ID 的 X2 语音、X2 预设姿势和 D1 模拟动作。
- 每次执行生成 18 项事务，最后生成 D1 零速度停止；所有结果标记为模拟证据。
- 控制台总览和“远遥示范”均可一键执行，详细页面展示设备图片、连接、围栏、节目单和联动清单。

## 运行示例

```bash
npm test

# 在仓库根目录启动已加载适配器的连接器后（设置 OUSIF_ADAPTER_PATHS 再 npm start），分别运行：
node examples/d1-teleop-client.mjs
node examples/x2-remote-guide-client.mjs
```

S4 可通过 `POST /connector/v1/demo/scenarios/S4/run` 或控制台按钮运行。

默认 API 为 `http://127.0.0.1:8080/connector/v1/demo`，可通过 `OUSIF_API_ROOT` 修改。两个客户端只访问模拟设备 `sim-agibot-d1-ultra-01` 和 `sim-agibot-x2-01`。

测试包括两个模拟适配器，以及两个边缘代理连接真实连接器进程的完整流程。边缘代理的单元测试和文件格式检查由 `packages/edge` 对所有厂商统一运行；核心包 `packages/core` 另外测试 S4 双机协同和两个示例客户端。模拟适配器生成的消息固定为 `vendor_path=null`、`vendor_method=null`、`vendor_topic=null`，表示没有调用任何厂商接口。

同一 `npm test` 命令还会检查本中英文 README 的双向链接、共享标识符和安全语义。

## 实机接入前置条件

只读接入按 `ousif-docs` 的设备接入手册操作即可。以下是让真机动作之前必须满足的条件，当前代码不支持真机动作：

1. 取得厂商交付的精确型号、固件、SDK／AimDK 版本和接口文档，并审核函数签名、坐标系、单位、超时和错误码。
2. 完成现场安全评审、操作授权、清场、低电策略、本地看门狗、人工接管和真实急停演练。
3. 把调用厂商接口的程序放在机器人旁边的边缘电脑上，不把设备接口直接暴露到公网。
4. 先模拟，再只读，再在空旷受控场地进行短时有人旁站测试；每阶段独立留证并可回滚。
5. S4 实机化还需审核实际建图／探查、围栏坐标、动作可用性、预设姿势 ID、语音内容、cue 时序和异常停止；未完成前只能运行模拟。
6. 按 `ousif-docs/D1_ULTRA_TELEOP_DEPLOYMENT.md` 和 `ousif-docs/X2_REMOTE_GUIDE_DEPLOYMENT.md` 完成部署与验收；同目录提供完整英文版。

## 公开资料

- [智元 D1 Edu／Ultra SDK](https://github.com/AgibotTech/agibot_D1_Edu-Ultra) 与[网页手册](https://agibottech.github.io/agibot_D1_Edu-Ultra/)
- [智元 AimDK X2 官方文档](https://x2-aimdk.agibot.com/zh-cn/latest/index.html)
- [AimRT 开源运行时](https://github.com/AimRT/AimRT)
- [灵犀 X2 官方产品页](https://www.agibot.com.cn/products/X2)

许可：Apache-2.0。GitHub：[OUSIF-ose](https://github.com/OUSIF-ose)；Gitee：[ousif](https://gitee.com/ousif)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
