// Copies adapters/example for a new vendor or a further model of one. Nothing is overwritten.
//   npm run new-adapter -- <vendor> <model>        for example: npm run new-adapter -- acme r2
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.env.OUSIF_REPOSITORY || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const [vendor = '', model = ''] = process.argv.slice(2);
const stop = (message) => { console.error(message); process.exit(1); };
if (!/^[a-z][a-z0-9]{1,30}$/.test(vendor) || !/^[a-z][a-z0-9-]{0,30}$/.test(model)) {
  stop('用法：npm run new-adapter -- 厂商 型号\n厂商用小写英文字母和数字，例如 acme；型号还可以用连字符，例如 r2、scout-pro。都以字母开头。');
}
if (vendor === 'example') stop('example 是模板自己的名字，请写实际的厂商');

const module = model.replaceAll('-', '_');
const reader = model.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
const label = `${vendor.toUpperCase()} ${model.toUpperCase()}`;
const rename = (text) => text
  .replaceAll('example-rover', `${vendor}-${model}`).replaceAll('Example Rover', label).replaceAll('示例巡检车', label)
  .replaceAll('adapters/example', `adapters/${vendor}`).replaceAll('example_sdk', `${vendor}_sdk`).replaceAll('example_tray_open', `${vendor}_tray_open`)
  .replaceAll('Rover', reader).replaceAll('rover_readonly', `${module}_readonly`).replaceAll('test_rover', `test_${module}`)
  .replaceAll('"rover"', `"${model}"`).replaceAll('rover.', `${model}.`);

// Facts about the device are not copied from the example: a wrong stop method in a Profile is worse than none.
const blank = {
  device_type: 'TODO', vendor: 'TODO 厂商名称', model: 'TODO 铭牌上的准确型号', firmware_version: 'TODO 在设备上查到的版本',
  endpoint: 'TODO 从实验室电脑访问设备用的地址', minimal_risk_state: 'TODO', vendor_sdk: 'TODO 厂商 SDK 或接口文档的名称和版本',
  onsite_stop: 'TODO 现场人员不靠电脑怎么让它停下来：按哪个键，设备会变成什么样',
};
const profile = (text) => Object.entries(blank).reduce((result, [name, value]) => result.replace(new RegExp(`("${name}": )"[^"]*"`), `$1${JSON.stringify(value)}`), text)
  .replace(/"performance": \{[^}]*\}/, '"performance": {}');
const binding = (text) => text
  .replace(/"status_note": "[^"]*"/, '"status_note": "TODO 资料来源和核对日期"').replace(/("vendor_(?:method|sdk)": )"[^"]*"/g, '$1"TODO"')
  .replace(/("(?:name|version|manual|runtime|returns|conversion|precondition|effect|note|手册|coordinate_frame)": )"[^"]*"/g, '$1"TODO"')
  .replace('"note": "TODO"', '"note": "TODO 连接和断开时设备会做什么。遥控器会失去控制权的，takes_control 改成 true"');
const program = (text) => text.replace(/^"""Read-only[\s\S]*?"""$/m, `"""Read-only edge agent for the Example Rover.

TODO 连接和断开时设备会做什么，连接前要不要先处于安全姿态 / what the device does when the agent connects and disconnects

    python3 rover_readonly.py --config config/rover.example.json --once
"""`);
const standIn = (text) => text.replace(/^"""[\s\S]*?"""$/m, `"""Stands in for the vendor SDK in the tests.

TODO 改成与厂商 SDK 相同的函数、单位和返回值 / give it the functions, units and return values of the vendor SDK
"""`);
const config = (text) => text.replace(/"robot_ip": "[^"]*"/, '"robot_ip": "TODO 设备地址"');

const template = path.join(root, 'adapters/example');
const target = path.join(root, 'adapters', vendor);
const files = [
  ['profiles/rover.device-profile.json', profile], ['bindings/rover.binding.json', binding], ['edge/config/rover.example.json', config],
  ['edge/rover_readonly.py', program], ['edge/test/test_rover.py'], ['edge/fake_sdk/example_sdk.py', standIn],
].map(([file, edit = (text) => text]) => ({ file: rename(file).replace('rover', module), text: rename(edit(fs.readFileSync(path.join(template, file), 'utf8'))) }));

const shared = `edge/fake_sdk/${vendor}_sdk.py`; // one stand-in per vendor SDK, kept when a further model is added
const present = files.filter(({ file }) => file !== shared && fs.existsSync(path.join(target, file)));
if (present.length) stop(`已经有这些文件，没有改动：\n${present.map(({ file }) => `  adapters/${vendor}/${file}`).join('\n')}`);
const written = files.filter(({ file }) => !fs.existsSync(path.join(target, file)));
for (const { file, text } of written) {
  fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
  fs.writeFileSync(path.join(target, file), text);
}
console.log(`已生成：
${written.map(({ file }) => `  adapters/${vendor}/${file}`).join('\n')}

现在就能用模拟的 SDK 运行：
  python3 adapters/${vendor}/edge/${module}_readonly.py --config adapters/${vendor}/edge/config/${model}.example.json --once

接下来逐项填写，全部填完才能登记真机、通过测试：
  grep -rn TODO adapters/${vendor}
  npm test --workspace @ousif/edge

每一步怎么做：https://github.com/OUSIF-ose/ousif-docs/blob/main/devices/new-device.md`);
