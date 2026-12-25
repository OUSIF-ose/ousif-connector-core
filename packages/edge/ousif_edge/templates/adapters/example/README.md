# 示例厂商

> 四台不存在的设备，每种接口一台。它们有两个用途：没有真机时，用它们把接入过程完整走一遍；接入新厂商时，用它们作模板。

它随 [`ousif-edge`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.md) 一起安装，`ousif-edge example` 把这些文件复制到当前文件夹的 `adapters/example/`。

| 型号 | 设备 | 接口 | 模拟的设备 |
| --- | --- | --- | --- |
| `rover` | 示例巡检车 | 厂商自己的 SDK | `edge/fake_sdk/example_sdk.py` |
| `drone` | 示例无人机 | MAVLink 遥测 | `ousif-edge` 里的模拟飞控 |
| `agv` | 示例搬运车 | VDA 5050 | `ousif-edge` 里的模拟 MQTT 代理和车辆 |
| `helper` | 示例服务机器人 | ROS 2 标准消息 | `ousif-edge` 里的 ROS 2 替身，不需要安装 ROS 2 |

每个型号有同样的五个文件，下面以 `rover` 为例：

| 文件 | 内容 |
| --- | --- |
| `profiles/rover.device-profile.json` | 设备 Profile：一台设备的编号、型号、能读到什么、现场怎么停 |
| `bindings/rover.binding.json` | 接口绑定：通用状态字段和 OUSIF 动作对应厂商的哪个接口 |
| `edge/rover_readonly.py` | 读取程序：从厂商接口读状态，换算成通用单位 |
| `edge/config/rover.example.json` | 边缘代理配置：设备地址、上报间隔和读取程序的设置 |
| `edge/test/test_rover.py` | 读取程序的测试 |

## 演练

不需要机器人，也不需要连接器。四个型号的命令相同，只是名称不同：

```bash
ousif-edge example
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once
python3 adapters/example/edge/drone_readonly.py --config adapters/example/edge/config/drone.example.json --once
ousif-edge check --vendor example
```

数据来自模拟的设备，所以每一条状态都带有提醒 `SIMULATED_SOURCE`。要连同连接器和控制台一起演练，见[实验室电脑准备](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/lab-setup.md)第 6 节。

## 作模板

不要手工复制，用命令生成。`--interface` 决定以哪个型号为模板，不写时是 `sdk`：

```bash
ousif-edge new acme r2
ousif-edge new acme x1 --interface mavlink
```

它会换掉所有名称，并把每台设备必须自己填写的内容改成 `TODO`。说明见 [`ousif-edge`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.md)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
