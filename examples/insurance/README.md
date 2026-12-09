# 保险中台 CSV 合成示例

[English version](README.en.md)

这些文件仅用于 `0.2.0-draft.0` 模拟联调。机构、人员、设备序列号、检测结论、服务合同和保险产品均为合成示例，不是真实主体或商业文件。

## 使用顺序

1. 在控制台“保险中台→导入中心”选择资源并下载空白模板，或以本目录对应文件为起始模板。
2. 按 `manifest.json` 的 `import_order` 建立引用关系。`assets.csv` 还依赖连接器中已经登记的 `sim-dji-m30-01`；如环境不同，改为本环境已登记的模拟设备 ID。
3. 数组列用半角 `|` 分隔；`specifications`、`readings` 使用 JSON 对象；`entitlements` 使用 JSON 数组。CSV 采用 UTF-8，含逗号或 JSON 的字段须用双引号包裹，字段内双引号写成两个双引号。
4. 填写“当前责任人 ID”，先点“预览并验证”。只有所选内容未改变且整批为 `VALIDATED`，才可点“正式写入已验证内容”。
5. 正式导入逐行返回结果；`PARTIAL` 表示部分成功，`FAILED` 表示失败。先修正错误，再用不冲突的新 ID 导入，不能将预览批次当作已入库。

## 字段契约

请求字段、枚举和必填项以 `ousif-protocol-spec/schemas/insurance-platform.schema.json` 为准；资源到 Schema 定义的对应关系见 `manifest.json`。控制台最多读取 1 MB、每次 1–500 行，服务端再次校验，不因浏览器校验通过而省略服务端检查。

不要在 CSV 中放置密码、Token、私钥、身份证号、金融账户、精确个人轨迹、真实保单或未授权商业资料。`DECLARED` 只是登记声明；`VERIFIED` 也只能表示所引用的外部核验证据，不是 OUSIF 颁发的资质或认证。
