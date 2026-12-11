# OUSIF Phase-1 架构说明

## 五层互操作（对齐 2026 多厂商互操作实践）

| 层 | 关注点 | 本仓库实现 |
|---|---|---|
| 传输与格式 | 消息 schema、编码、发现、链路安全 | `proto/ousif_v1.proto`、MAVLink/VDA5050/ROS2 方言 |
| 任务生命周期 | 状态、允许迁移、accept/cancel/complete 语义 | `TaskState`、Hub.emit |
| 能力与健康 | 设备声明当前能做什么、单位与阈值 | `Profile.capabilities`、`Device.health`、Function Pool 水位 |
| 权限与停止 | 谁可下发、控制权移交、停止优先级、断链行为 | `TISA.authorize`、`hub.stop` |
| 时间与证据 | 时钟源、日志字段、命令-审批-动作关联 | `now_iso`、`correlation_id`、`Event` 审计链 |

## 与物理 AI / 世界模型的接口

世界模型被抽象为 `WorldModelBridge.predict(action, horizon)`，返回带置信度与告警的 `Prediction`。场景层在发起高风险动作前先调用预测：高风、人群密集等情形会降级为感知或状态查询。这体现「先在模型里测试，再到物理世界执行」的物理 AI 范式。

## 四级语义互操作

语法（schema）→ 语义（Universal Verb + Profile）→ 行为（TaskState + 方言映射）→ 保障（RDP + TISA + Evidence）。
