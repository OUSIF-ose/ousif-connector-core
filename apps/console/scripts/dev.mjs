import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sibling = path.resolve(root, '..')
const core = path.join(sibling, 'ousif-connector-core')
const adapters = [
  path.join(sibling, 'ousif-adapter-dji/src/index.js'),
  path.join(sibling, 'ousif-adapter-ugv/src/index.js'),
  path.join(sibling, 'ousif-adapter-robot/src/index.js'),
  path.join(sibling, 'ousif-adapter-robot/src/agibot-d1-ultra.js'),
].join(path.delimiter)
const args = process.argv.slice(2)
if (!args.includes('--port')) args.push('--port', '7100')
if (!args.includes('--host')) args.push('--host', '0.0.0.0')
let backend
let shuttingDown = false

async function backendReady() {
  try { return (await fetch('http://127.0.0.1:18080/healthz', { signal: AbortSignal.timeout(700) })).ok } catch { return false }
}
if (fs.existsSync(path.join(core, 'src/server.js')) && !(await backendReady())) {
  backend = spawn(process.execPath, [path.join(core, 'src/server.js')], {
    cwd: core,
    env: { ...process.env, PORT: '18080', OUSIF_ADAPTER_PATHS: adapters, OUSIF_DB: path.join(root, '.dev-data/ousif.db') },
    stdio: 'inherit',
  })
  backend.on('exit', (code) => { if (!shuttingDown && code) console.error(`Connector backend exited with ${code}`) })
}
const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), ...args], { cwd: root, stdio: 'inherit' })
function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  vite.kill('SIGTERM')
  backend?.kill('SIGTERM')
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
vite.on('exit', (code) => {
  shutdown()
  process.exit(code || 0)
})
