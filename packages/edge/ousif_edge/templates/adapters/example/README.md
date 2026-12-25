# 示例厂商

> 一台不存在的设备：Example Rover（示例巡检车）。它有两个用途：没有真机时，用它把接入过程完整走一遍；接入新厂商时，用它作模板。

它随 [`ousif-edge`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.md) 一起安装，`ousif-edge example` 把这些文件复制到当前文件夹的 `adapters/example/`。

| 文件 | 内容 |
| --- | --- |
| `profiles/rover.device-profile.json` | 设备 Profile：一台设备的编号、型号、能读到什么、现场怎么停 |
| `bindings/rover.binding.json` | 接口绑定：通用状态字段和 OUSIF 动作对应厂商的哪个接口 |
| `edge/rover_readonly.py` | 读取程序：从厂商 SDK 读状态，换算成通用单位 |
| `edge/config/rover.example.json` | 边缘代理配置：SDK 的位置、设备地址、上报间隔 |
| `edge/fake_sdk/example_sdk.py` | 模拟的厂商 SDK，演练和测试时代替真正的 SDK |
| `edge/test/test_rover.py` | 读取程序的测试 |

## 演练

不需要机器人，也不需要连接器：

```bash
ousif-edge example
python3 adapters/example/edge/rover_readonly.py --config adapters/example/edge/config/rover.example.json --once
ousif-edge check --vendor example
```

要连同连接器和控制台一起演练，见[实验室电脑准备](https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/lab-setup.md)第 6 节。

## 作模板

不要手工复制，用命令生成：

```bash
ousif-edge new acme r2
```

它会换掉所有名称，并把每台设备必须自己填写的内容改成 `TODO`。说明见 [`ousif-edge`](https://github.com/OUSIF-ose/ousif-connector-core/blob/main/packages/edge/README.md)。

<!-- OUSIF-ENGLISH-SECTION -->
## Full English version

[Read the complete English translation](README.en.md). The Chinese document is the working source of truth; both language versions must be updated in the same change.
