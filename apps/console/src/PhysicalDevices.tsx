import { Badge } from '@/components/ui/badge'
import stateSchema from '../../../packages/edge/ousif_edge/schemas/device-state.schema.json'
import type { Device } from './types'

// Names and units come from the common state fields, so a device of any vendor is shown without code of its own.
const FIELDS = stateSchema.properties as Record<string, { title: string; 'x-unit'?: string }>
const INNER: Record<string, string> = { latitude: '纬度', longitude: '经度', altitude_m: '海拔（m）' }
// Written by the edge agent and the connector for the record, or shown elsewhere on the card
const NOT_LISTED = new Set(['source', 'boot_id', 'agent_version', 'simulation', 'received_at', 'warnings', 'unread_fields'])

function text(value: unknown): string {
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return String(Number(value.toFixed(3)))
  if (Array.isArray(value)) return value.length ? value.map(text).join('，') : '无'
  if (value && typeof value === 'object') return Object.entries(value).map(([name, item]) => `${INNER[name] ?? name} ${text(item)}`).join('，')
  return value === null || value === undefined ? '—' : String(value)
}

const strings = (value: unknown) => (Array.isArray(value) ? value.map(String) : [])
const age = (ms?: number | null) => (ms === null || ms === undefined ? '还没有收到状态' : ms < 60_000 ? `${Math.round(ms / 1000)} 秒前更新` : `${Math.round(ms / 60_000)} 分钟前更新`)

export function LiveBadge({ device }: { device: Device }) {
  const online = device.health === 'ONLINE'
  return <Badge variant="outline" className={online ? 'live-badge online' : 'live-badge offline'}>真机 · 只读 · {online ? '在线' : '离线'}</Badge>
}

/** The state of every physical device, with all fields that its edge agent reports. */
export function PhysicalDevices({ devices }: { devices: Device[] }) {
  if (!devices.length) return null
  return <section className="panel">
    <div className="panel-head"><div><p className="section-kicker">PHYSICAL DEVICES</p><h2>真机状态</h2><p>所有厂商的设备按同一套名称和单位显示。直接显示英文代号的，是厂商特有的状态。</p></div><Badge variant="outline">{devices.length} 台真机</Badge></div>
    <div className="physical-grid">{devices.map((device) => {
      const state = (device.telemetry ?? {}) as Record<string, unknown>
      const explains = (name: string) => name.endsWith('_text') && name.slice(0, -5) in state // shown with the code it explains
      const listed = [...Object.keys(FIELDS), ...Object.keys(state).filter((name) => !(name in FIELDS))].filter((name) => name in state && !NOT_LISTED.has(name) && !explains(name))
      const warnings = strings(state.warnings)
      const unread = strings(state.unread_fields)
      return <article className={device.health === 'ONLINE' ? 'physical-card' : 'physical-card stale'} key={device.device_id}>
        <header><div><h3>{device.name}</h3><p>{[device.vendor, device.model].filter(Boolean).join(' ') || device.device_class}{device.firmware_version && `，固件 ${device.firmware_version}`}</p></div><LiveBadge device={device} /></header>
        {warnings.length > 0 && <p className="physical-warning">提醒：{warnings.join('、')}</p>}
        <dl>{listed.map((name) => <div key={name}><dt title={name}>{FIELDS[name]?.title.split(' / ')[0] ?? <code>{name}</code>}</dt><dd>{text(state[name])}{`${name}_text` in state && `（${text(state[`${name}_text`])}）`}{FIELDS[name]?.['x-unit'] && <small> {FIELDS[name]['x-unit']}</small>}</dd></div>)}</dl>
        {unread.length > 0 && <p className="physical-warning">读不到：{unread.join('、')}</p>}
        <footer><code>{device.device_id}</code><span>{age(device.telemetry_age_ms)}</span></footer>
      </article>
    })}</div>
  </section>
}
