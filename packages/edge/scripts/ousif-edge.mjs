// Runs the command line of the edge agent package from this checkout, without installing it:
//   npm run edge -- check                 the same as: ousif-edge check
//   npm run new-adapter -- acme r2        the same as: ousif-edge new acme r2
// The files are those of this repository unless --dir names another folder.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const edge = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repository = process.env.OUSIF_REPOSITORY || path.resolve(edge, '../..');
const given = process.argv.slice(2);
const command = given.find((argument) => !argument.startsWith('-'));
const here = ['new', 'example', 'check'].includes(command) && !given.some((argument) => argument === '--dir' || argument.startsWith('--dir=') || argument === '-h' || argument === '--help');
const python = process.env.PYTHON || (spawnSync('python3', ['--version']).status === 0 ? 'python3' : 'python');
const result = spawnSync(python, ['-m', 'ousif_edge', ...given, ...(here ? ['--dir', repository] : [])], {
  stdio: 'inherit',
  cwd: process.env.INIT_CWD || process.cwd(), // npm runs a script in the folder of its package; paths are meant from where the command was typed
  env: { ...process.env, PYTHONPATH: [edge, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
});
if (result.error) console.error(`没有找到 Python（${python}）。先安装 Python 3.10 或更新的版本，或者用环境变量 PYTHON 指明它的位置`);
process.exit(result.status ?? 1);
