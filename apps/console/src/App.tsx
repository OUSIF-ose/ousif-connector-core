import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Activity, BookOpen, Box, CheckCircle2, ChevronRight, CircleDot, ClipboardList,
  Code2, Cpu, Download, ExternalLink, FileJson, Gamepad2, GitBranch, History, LayoutDashboard,
  Loader2, MapPin, Network, Play, RefreshCw, Search, Server, ShieldCheck, X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api, post, setApiKey, UnauthorizedError } from './api'
import TeleopLab from './TeleopLab'
import OnboardingLab from './OnboardingLab'
import AuthorizationLab from './AuthorizationLab'
import RiskLab from './RiskLab'
import InsurancePlatform from './InsurancePlatform'
import { LiveBadge, PhysicalDevices } from './PhysicalDevices'
import type { AdapterManifest, AuditItem, DashboardData, Device, Task } from './types'

const NAV: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: '运行总览', icon: LayoutDashboard },
  { id: 'devices', label: '设备与接入', icon: Server },
  { id: 'onboarding', label: '接入与联调', icon: Box },
  { id: 'authorization', label: '授权与离线协同', icon: ShieldCheck },
  { id: 'adapters', label: '适配器中心', icon: Network },
  { id: 'teleop', label: '远遥示范', icon: Gamepad2 },
  { id: 'tasks', label: '指令工作台', icon: ClipboardList },
  { id: 'insurance', label: '保险中台', icon: ShieldCheck },
  { id: 'risk', label: '风险与保险', icon: Activity },
  { id: 'audit', label: '事件与审计', icon: History },
  { id: 'contracts', label: '契约与共建', icon: BookOpen },
]
const SCENES = [
  { id: 'S1', title: '城市巡防', subtitle: '空中巡查＋地面核查', action: 'patrol.start / inspection.start' },
  { id: 'S2', title: '物流配送', subtitle: '运输段执行＋交接追溯', action: 'delivery.start' },
  { id: 'S3', title: '文旅服务', subtitle: '导览任务＋园区巡查', action: 'guide.start / inspection.start' },
  { id: 'S4', title: '马戏表演', subtitle: 'X2 指挥＋D1 模拟表演', action: 'scene.inspect / zone.set / performance.*' },
]
const VIEW_TITLE: Record<string, string> = {
  overview: '运行总览', devices: '设备与接入', onboarding: '接入与联调', authorization: '授权与离线协同', adapters: '适配器中心', teleop: '远遥示范', tasks: '指令工作台', insurance: '保险中台', risk: '风险与保险', audit: '事件与审计', contracts: '契约与共建',
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `demo-${Date.now()}-${Math.random().toString(16).slice(2)}`
}
function formatTime(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
function TaskBadge({ state }: { state: string }) {
  const kind = state === 'SUCCEEDED' ? 'success' : ['FAILED', 'REJECTED', 'EXPIRED'].includes(state) ? 'danger' : state === 'UNKNOWN' ? 'unknown' : 'working'
  return <span className={`task-state ${kind}`}><CircleDot size={12} />{state}</span>
}
function Empty({ children }: { children: string }) {
  return <div className="empty"><FileJson size={24} /><p>{children}</p></div>
}

function UnlockForm({ message, onSubmit }: { message: string; onSubmit: (key: string) => void }) {
  const [value, setValue] = useState('')
  return <form className="unlock" onSubmit={(event) => { event.preventDefault(); onSubmit(value) }}>
    <h2>{message}</h2>
    <p>接入真机的连接器都设有访问密钥，由部署工程师保管。密钥只留在当前标签页，关闭页面后需要重新输入。</p>
    <label>访问密钥<input type="password" autoComplete="off" required value={value} onChange={(event) => setValue(event.target.value)} /></label>
    <Button type="submit" className="primary-action">进入控制台</Button>
  </form>
}

export default function App() {
  const [view, setView] = useState('overview')
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState('')
  const [locked, setLocked] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [scene, setScene] = useState('S1')
  const [query, setQuery] = useState('')
  const [deviceId, setDeviceId] = useState('sim-ugv-01')
  const [action, setAction] = useState('status.query')
  const [transactionId, setTransactionId] = useState('')
  const [payloadText, setPayloadText] = useState('{\n  "zone": "demo-zone-a"\n}')
  const [newDevice, setNewDevice] = useState({ device_id: '', name: '', adapter_id: 'ousif-simulator' })

  const load = useCallback(async () => {
    try {
      const [system, devices, adapters, tasks, audit] = await Promise.all([
        api<DashboardData['system']>('/system'), api<Device[]>('/devices'), api<AdapterManifest[]>('/adapters'),
        api<Task[]>('/tasks'), api<AuditItem[]>('/audit'),
      ])
      setData({ system, devices, adapters, tasks, audit })
      setError('')
      setLocked('')
    } catch (cause) {
      if (cause instanceof UnauthorizedError) {
        setData(null)
        setLocked(cause.message)
        return
      }
      setError(cause instanceof Error ? cause.message : '无法连接连接器服务')
    }
  }, [])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (!locked) void load() }, 4000)
    return () => window.clearInterval(timer)
  }, [load, locked])
  const feedback = useCallback((message: string) => {
    setError('')
    setNotice(message)
    window.setTimeout(() => void load(), 1000)
  }, [load])

  const runScene = async () => {
    setBusy('scene')
    try {
      const result = await post<{ name: string; tasks: Task[] }>(`/scenarios/${scene}/run`)
      feedback(`${result.name}：已创建 ${result.tasks.length} 项模拟任务，正在回读执行终态`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '场景运行失败') }
    finally { setBusy('') }
  }
  const runFixture = async (adapterId: string) => {
    const fixtures: Record<string, { device_id: string; topic?: string; message: unknown }> = {
      'dji-cloud': { device_id: 'sim-dji-m30-01', topic: 'thing/product/SIM-M30/osd', message: { bid: makeId(), tid: makeId(), data: { latitude: 22.5431, longitude: 114.0579, height: 0, battery: { capacity_percent: 92 }, flight_mode: 0 } } },
      'meituan-delivery': { device_id: 'sim-meituan-delivery-01', message: { order_ref: 'DEMO-ORDER-001', segment_id: 'SEGMENT-UAV-001', state: 'HANDOFF_PREPARED', occurred_at: new Date().toISOString(), handoff: { handoff_id: 'DEMO-HANDOFF-001', from_device_id: 'sim-meituan-delivery-01', to_device_id: 'sim-ugv-01', phase: 'PREPARE', evidence_ref: 'simulation-only' } } },
      'agibot-aimrt': { device_id: 'sim-agibot-x2-01', message: { interface: 'ousif.robot.task.v1', task_id: `DEMO-GUIDE-${Date.now()}`, state: 'RUNNING', progress: 0.25, diagnostics: { source: 'simulator', local_safety: 'not-connected' } } },
      'agibot-d1-ultra': { device_id: 'sim-agibot-d1-ultra-01', message: { interface: 'ousif.d1.state.v1', observed_at: new Date().toISOString(), source: 'highlevel', state: { battery_percent: 90, sdk_control_active: false, rpy: [0, 0, 0], quaternion: [0, 0, 0, 1] } } },
      'ousif-simulator': { device_id: 'sim-ugv-01', message: { data: { battery_percent: 80, health: 'ONLINE' } } },
    }
    setBusy(adapterId)
    try {
      await post(`/adapters/${adapterId}/ingest`, fixtures[adapterId])
      feedback('样例报文已通过适配器边界并写入审计；证据类型为模拟')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '样例载入失败') }
    finally { setBusy('') }
  }
  const dispatchTask = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('task')
    try {
      const payload = JSON.parse(payloadText) as Record<string, unknown>
      let lease: { lease_id: string; generation: number } | null = null
      if (!['status.query', 'safety.stop'].includes(action)) {
        lease = await post<{ lease_id: string; generation: number }>('/leases', { device_id: deviceId, owner: 'web-demo', ttl_seconds: 120 })
      }
      const task = await post<Task>('/tasks', { device_id: deviceId, action, transaction_id: transactionId || undefined, issuer: 'web-demo', payload, lease_id: lease?.lease_id, lease_generation: lease?.generation })
      feedback(`事务 ${task.transaction_id} ${task.duplicate ? '已返回已有结果（幂等记录）' : '已受理'}；请继续查看独立执行终态`)
      if (!transactionId) setTransactionId(task.transaction_id)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '指令提交失败，请检查 JSON、租约与动作能力') }
    finally { setBusy('') }
  }
  const registerDevice = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('register')
    try {
      const device = await post<Device>('/devices', { ...newDevice, profile_id: 'community-simulator', simulation: true, capabilities: ['模拟遥测', '两阶段回执'] })
      feedback(`模拟设备 ${device.device_id} 已注册`)
      setNewDevice({ device_id: '', name: '', adapter_id: 'ousif-simulator' })
    } catch (cause) { setError(cause instanceof Error ? cause.message : '设备注册失败') }
    finally { setBusy('') }
  }
  const exportSnapshot = () => {
    if (!data) return
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `ousif-snapshot-${new Date().toISOString().replaceAll(':', '-')}.json`
    link.click()
    URL.revokeObjectURL(url)
  }
  const filteredAudit = useMemo(() => data?.audit.filter((item) => `${item.event_type} ${item.entity_id} ${item.transaction_id || ''}`.toLowerCase().includes(query.toLowerCase())) || [], [data, query])
  const selectedScene = SCENES.find((item) => item.id === scene)!

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => setView('overview')} aria-label="OUSIF 连接器中台：返回运行总览">
          <img className="brand-logo" src={`${import.meta.env.BASE_URL}brand/ousif-logo.png`} alt="OUSIF 开放式无人系统接口论坛" />
          <span><strong>连接器中台</strong><small>CONNECTOR LAB</small></span>
        </button>
        <div className="workspace"><span className="pulse" />公共联调空间<span className="workspace-id">/ demo</span></div>
        <nav className="nav" aria-label="主导航">
          {NAV.map((item) => <button key={item.id} className={view === item.id ? 'nav-item active' : 'nav-item'} onClick={() => setView(item.id)} aria-current={view === item.id ? 'page' : undefined}><item.icon size={18} /><span>{item.label}</span><ChevronRight size={14} className="nav-chevron" /></button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="mini-contract"><GitBranch size={16} /><span>Contract<strong>v1.0 · draft</strong></span></div>
          <a href="https://github.com/OUSIF-ose" target="_blank" rel="noreferrer">GitHub<ExternalLink size={13} /></a>
          <a href="https://gitee.com/ousif" target="_blank" rel="noreferrer">Gitee<ExternalLink size={13} /></a>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div><p className="breadcrumb">OUSIF / 连接器中台 / {VIEW_TITLE[view]}</p><h1>{VIEW_TITLE[view]}</h1></div>
          <div className="topbar-actions">{data && <Badge variant="outline" className="simulation-badge"><ShieldCheck size={13} />{data.system.simulation_only ? '仅模拟联调' : '真机只读接入'}</Badge>}<Button variant="outline" size="sm" onClick={() => void load()} aria-label="刷新全部数据"><RefreshCw size={15} />刷新</Button></div>
        </header>
        {error && <div className="alert error" role="alert"><Activity size={17} /><span>{error}</span><button onClick={() => setError('')} aria-label="关闭错误提示"><X size={16} /></button></div>}
        {notice && <div className="alert success" role="status"><CheckCircle2 size={17} /><span>{notice}</span><button onClick={() => setNotice('')} aria-label="关闭成功提示"><X size={16} /></button></div>}
        {locked && <UnlockForm message={locked} onSubmit={(key) => { setApiKey(key); void load() }} />}
        {!data && !error && !locked && <div className="loading"><Loader2 className="spin" size={28} /><p>正在读取连接器契约与运行状态…</p></div>}
        {data && <main className="content">
          {view === 'overview' && <>
            <section className="hero-panel">
              <div className="hero-copy"><p className="section-kicker">OPEN INTERFACE · VERIFIABLE OPERATION</p><h2>让异构设备接入<br />成为可验证的工程过程</h2><p>统一信封、能力画像、控制租约与两阶段回执。所有页面数据来自当前 Node.js 24＋SQLite 运行服务，所有厂商样例均明确标记为模拟。</p><div className="runtime-line"><span>{data.system.version}</span><span>{data.system.runtime}</span><span>工作区 / {data.system.workspace}</span></div><a className="hero-brand" href="https://github.com/OUSIF-ose/ousif-docs/blob/main/BRAND.md" target="_blank" rel="noreferrer" aria-label="了解 OUSIF 与 USYS Research 的发起及统筹关系"><img src={`${import.meta.env.BASE_URL}brand/usys-research-logo.png`} alt="USYS Research 深圳市中安无人系统研究院" /><span className="hero-brand-copy"><strong>OUSIF × USYS Research</strong><small>深圳市中安无人系统研究院发起并统筹</small></span><span className="brand-signals" aria-hidden="true"><i /><i /><i /></span></a></div>
              <div className="architecture" aria-label="连接器架构示意"><div><BookOpen size={19} />北向业务平台</div><span>REST / JSON</span><div><Code2 size={19} />OUSIF 统一契约</div><span>租约 · 幂等 · 审计</span><div><Network size={19} />适配器边界</div><span>能力声明</span><div><Cpu size={19} />设备与基础设施</div></div>
            </section>
            <section className="metrics" aria-label="运行指标">
              <div className="metric-devices"><span>登记设备</span><strong>{data.system.metrics.devices}</strong><small>{data.system.metrics.simulations} 台模拟 · {data.system.metrics.devices - data.system.metrics.simulations} 台真实</small></div>
              <div className="metric-health"><span>在线健康</span><strong>{data.system.metrics.online}</strong><small>按当前设备健康状态统计</small></div>
              <div className="metric-transactions"><span>事务记录</span><strong>{data.system.metrics.tasks}</strong><small>{data.system.metrics.running} 项进行中</small></div>
              <div className="metric-unknown"><span>待对账</span><strong>{data.system.metrics.unknown}</strong><small>UNKNOWN 不自动重发</small></div>
            </section>
            <div className="overview-grid">
              <section className="panel scene-panel"><div className="panel-head"><div><p className="section-kicker">VERTICAL SLICE</p><h3>运行一个完整场景</h3></div><span className="label">租约 → 受理 → 终态</span></div>
                <div className="scene-tabs" role="tablist" aria-label="选择演示场景">{SCENES.map((item) => <button key={item.id} role="tab" aria-selected={scene === item.id} className={scene === item.id ? 'scene-tab selected' : 'scene-tab'} onClick={() => setScene(item.id)}><strong>{item.id} · {item.title}</strong><span>{item.subtitle}</span></button>)}</div>
                <div className="scene-detail"><div><span className="label">当前动作</span><code>{selectedScene.action}</code><p>仅操作模拟设备；场景中的每个动作独立记录事务、受理和结果证据。</p></div><Button onClick={() => void runScene()} disabled={!!busy} className="primary-action">{busy === 'scene' ? <Loader2 className="spin" /> : <Play />}运行 {scene} 演示</Button></div>
              </section>
              <section className="panel boundary-panel"><div className="panel-head"><h3>证据边界</h3><ShieldCheck size={18} /></div><ul>{data.system.boundaries.map((item) => <li key={item}><CheckCircle2 size={15} />{item}</li>)}</ul><button className="text-link" onClick={() => setView('contracts')}>查看契约与迁移说明<ChevronRight size={14} /></button></section>
            </div>
            <section className="panel table-panel"><div className="panel-head"><div><p className="section-kicker">TRANSACTION LEDGER</p><h3>最新指令事务</h3></div><button className="text-link" onClick={() => setView('tasks')}>全部事务<ChevronRight size={14} /></button></div><TaskTable tasks={data.tasks.slice(0, 5)} /></section>
          </>}

          {view === 'devices' && <div className="view-stack">
            <PhysicalDevices devices={data.devices.filter((device) => !device.simulation)} />
            <section className="panel"><div className="panel-head"><div><p className="section-kicker">DEVICE REGISTRY</p><h2>设备注册与运行画像</h2><p>设备身份、能力、门禁、适配器和最新遥测来自同一注册表。</p></div><Badge variant="outline">{data.devices.length} 台登记</Badge></div>
              <details className="register-form"><summary><Box size={16} />注册一台模拟设备<ChevronRight size={15} /></summary><form onSubmit={(event) => void registerDevice(event)}><label>设备标识<input required value={newDevice.device_id} onChange={(event) => setNewDevice({ ...newDevice, device_id: event.target.value })} placeholder="例如 sim-robot-02" /></label><label>显示名称<input required value={newDevice.name} onChange={(event) => setNewDevice({ ...newDevice, name: event.target.value })} placeholder="例如 园区机器人 02" /></label><label>适配器<select value={newDevice.adapter_id} onChange={(event) => setNewDevice({ ...newDevice, adapter_id: event.target.value })}>{data.adapters.filter((adapter) => !adapter.live).map((adapter) => <option key={adapter.id} value={adapter.id}>{adapter.name}</option>)}</select></label><Button type="submit" disabled={!!busy}>{busy === 'register' ? <Loader2 className="spin" /> : <Box />}注册模拟设备</Button></form></details>
              <DeviceTable devices={data.devices} /></section>
          </div>}

          {view === 'onboarding' && <OnboardingLab onFeedback={feedback} onError={setError} onChanged={() => void load()} onNavigate={setView} />}

          {view === 'authorization' && <AuthorizationLab devices={data.devices} onFeedback={feedback} onError={setError} onChanged={() => void load()} />}

          {view === 'insurance' && <InsurancePlatform devices={data.devices} onFeedback={feedback} onError={setError} onChanged={() => void load()} />}

          {view === 'risk' && <RiskLab devices={data.devices} onFeedback={feedback} onError={setError} onChanged={() => void load()} />}

          {view === 'adapters' && <div className="view-stack"><section className="section-intro"><p className="section-kicker">ADAPTER SPI</p><h2>适配器不是名称映射，而是证据边界</h2><p>每个适配器声明协议、版本、支持动作、不支持能力和验证来源。点击“载入样例”可实际调用解析接口并生成审计记录。</p></section><div className="adapter-grid">{data.adapters.map((adapter) => <article className="adapter-card" key={adapter.id}><div className="adapter-top"><span className="adapter-icon"><Network size={20} /></span><Badge variant="outline" className={adapter.live ? 'live' : 'simulation-badge'}>{adapter.live ? '真机只读' : '模拟演示'}</Badge></div><h3>{adapter.name}</h3><p className="adapter-vendor">{adapter.vendor} · {adapter.protocol}</p><dl><div><dt>适配器 ID</dt><dd><code>{adapter.id}</code></dd></div><div><dt>版本</dt><dd>{adapter.version}</dd></div><div><dt>状态</dt><dd>{adapter.status}</dd></div></dl><div className="tags">{adapter.capabilities.map((item) => <span key={item}>{item}</span>)}</div>{adapter.unsupported && <p className="unsupported"><strong>不包含：</strong>{adapter.unsupported.join('、')}</p>}{!adapter.live && <Button variant="outline" onClick={() => void runFixture(adapter.id)} disabled={!!busy}>{busy === adapter.id ? <Loader2 className="spin" /> : <FileJson />}载入样例报文</Button>}</article>)}</div></div>}

          {view === 'teleop' && <TeleopLab onFeedback={feedback} onError={setError} />}

          {view === 'tasks' && <div className="view-stack"><div className="task-layout"><section className="panel command-panel"><div className="panel-head"><div><p className="section-kicker">COMMAND CONSOLE</p><h2>指令事务验证</h2></div><Code2 size={20} /></div><form onSubmit={(event) => void dispatchTask(event)}><label>目标设备<select value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>{data.devices.filter((device) => device.simulation).map((device) => <option key={device.device_id} value={device.device_id}>{device.name} / {device.device_id}</option>)}</select></label><label>标准动作<select value={action} onChange={(event) => setAction(event.target.value)}>{['status.query', 'patrol.start', 'inspection.start', 'scene.inspect', 'delivery.start', 'guide.start', 'guide.pause', 'guide.resume', 'guide.stop', 'speech.play', 'pose.perform', 'zone.set', 'performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle', 'robot.stand', 'robot.lie', 'robot.stop', 'safety.stop'].map((item) => <option key={item}>{item}</option>)}</select></label><label>事务 ID（留空自动生成）<input value={transactionId} onChange={(event) => setTransactionId(event.target.value)} placeholder="重复使用同一 ID 可验证幂等" /></label><label>载荷 JSON<textarea rows={7} value={payloadText} onChange={(event) => setPayloadText(event.target.value)} spellCheck={false} /></label><p className="form-note">控制动作将先获取 120 秒模拟租约；安全停止不依赖普通控制租约。真实设备不会收到任何消息。</p><Button type="submit" disabled={!!busy} className="primary-action">{busy === 'task' ? <Loader2 className="spin" /> : <Play />}提交模拟事务</Button></form></section><section className="panel contract-note"><ShieldCheck size={22} /><h3>两阶段回执</h3><div><strong>ACCEPTED</strong><span>适配器已受理，不代表完成</span></div><div><strong>SUCCEEDED / FAILED</strong><span>独立结果消息确认终态</span></div><div><strong>UNKNOWN</strong><span>保留资源占用并对账，不盲目重试</span></div></section></div><section className="panel table-panel"><div className="panel-head"><h2>事务账本</h2><Badge variant="outline">{data.tasks.length} 条</Badge></div><TaskTable tasks={data.tasks} /></section></div>}

          {view === 'audit' && <section className="panel"><div className="panel-head"><div><p className="section-kicker">AUDIT TRAIL</p><h2>事件与证据链</h2><p>注册、遥测、租约、受理和结果分别留痕，不使用后补日志掩盖链路缺口。</p></div><label className="search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索事件、设备或事务" /></label></div>{filteredAudit.length ? <div className="audit-list">{filteredAudit.map((item) => <article key={item.id}><span className="audit-dot" /><div><strong>{item.event_type}</strong><p>{item.entity_id}{item.transaction_id ? ` · ${item.transaction_id}` : ''}</p><code>{JSON.stringify(item.payload)}</code></div><time>{formatTime(item.created_at)}</time></article>)}</div> : <Empty>没有符合搜索条件的审计记录</Empty>}</section>}

          {view === 'contracts' && <div className="view-stack"><section className="contract-hero"><div><p className="section-kicker">MACHINE-READABLE STANDARD</p><h2>文码同发，从统一信封开始</h2><p>当前草案统一 L0–L3 数据保护级别、独立风险评分、命令两阶段终态、六段式候选 Topic 和可机器校验的信封字段。任何破坏性变更都必须附迁移说明和负向测试。</p><Button onClick={exportSnapshot} className="primary-action"><Download />导出当前运行快照</Button></div><div className="envelope-code"><span>GEN-MSG-001</span><code>{`{\n  spec_version: "1.0",\n  message_id: "uuid",\n  transaction_id: "transaction",\n  occurred_at / sent_at / expires_at,\n  auth_context: { lease_id, lease_generation },\n  payload: { ... },\n  signature: null\n}`}</code></div></section><div className="contract-links"><a href="https://github.com/OUSIF-ose/ousif-protocol-spec" target="_blank" rel="noreferrer"><BookOpen />协议唯一真源<ExternalLink size={15} /></a><a href="https://github.com/OUSIF-ose/ousif-protocol-spec/blob/main/MIGRATION.md" target="_blank" rel="noreferrer"><GitBranch />版本迁移说明<ExternalLink size={15} /></a><a href="https://github.com/OUSIF-ose/ousif-conformance-suite" target="_blank" rel="noreferrer"><ShieldCheck />一致性测试<ExternalLink size={15} /></a></div><section className="panel"><div className="panel-head"><h2>社区共建原则</h2></div><div className="principles"><div><strong>01 · 已实现</strong><p>必须能调用、能复现、能回读结果。</p></div><div><strong>02 · 模拟</strong><p>必须标注 simulated，不替代实机证据。</p></div><div><strong>03 · 规划</strong><p>不作为当前能力或交付承诺。</p></div><div><strong>04 · 认证</strong><p>仅由正式流程和可验证报告支持。</p></div></div></section></div>}
        </main>}
        <footer className="footer">
          <a className="footer-brand" href="https://github.com/OUSIF-ose/ousif-docs/blob/main/BRAND.md" target="_blank" rel="noreferrer" aria-label="查看 OUSIF 品牌、标志与产权说明">
            <img src={`${import.meta.env.BASE_URL}brand/usys-research-logo.png`} alt="深圳市中安无人系统研究院 USYS Research" />
            <span><strong>深圳市中安无人系统研究院发起并统筹</strong><small>Copyright © 2026 USYS Research. All rights reserved.</small></span>
          </a>
          <span className="footer-meta"><span>OUSIF Connector Lab · 开放工程初稿</span><span>本地安全面优先 · AI 不直接控制设备</span></span>
        </footer>
      </div>
    </div>
  )
}

function TaskTable({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return <Empty>暂无事务。运行一个场景或提交一条模拟指令即可开始。</Empty>
  return <div className="table-wrap"><table><thead><tr><th>状态</th><th>动作</th><th>目标设备</th><th>事务 ID</th><th>证据</th><th>更新时间</th></tr></thead><tbody>{tasks.map((task) => <tr key={`${task.source}-${task.transaction_id}-${task.action}`}><td data-label="状态"><TaskBadge state={task.state} /></td><td data-label="动作"><code>{task.action}</code></td><td data-label="目标设备">{task.device_id}</td><td data-label="事务 ID"><span className="mono truncate">{task.transaction_id}</span></td><td data-label="证据"><span className="evidence">{task.result?.evidence_type || 'SIMULATED_ACCEPTANCE'}</span></td><td data-label="更新时间">{formatTime(task.updated_at)}</td></tr>)}</tbody></table></div>
}
function DeviceTable({ devices }: { devices: Device[] }) {
  return <div className="table-wrap"><table><thead><tr><th>设备</th><th>类型 / 门禁</th><th>适配器</th><th>位置</th><th>电量</th><th>证据</th></tr></thead><tbody>{devices.map((device) => <tr key={device.device_id}><td data-label="设备"><div className="device-name"><Cpu size={17} /><span><strong>{device.name}</strong><small>{device.device_id}</small></span></div></td><td data-label="类型 / 门禁"><span>{device.device_class}</span>{device.vendor && <small className="table-sub">{device.vendor} {device.model}</small>}<small className="table-sub">{device.gate_state}</small></td><td data-label="适配器"><code>{device.adapter_id}</code></td><td data-label="位置">{device.telemetry?.position ? <span className="location"><MapPin size={13} />{device.telemetry.position.latitude.toFixed(4)}, {device.telemetry.position.longitude.toFixed(4)}</span> : '—'}</td><td data-label="电量">{device.telemetry?.battery_percent ?? '—'}{typeof device.telemetry?.battery_percent === 'number' && '%'}</td><td data-label="证据">{device.simulation ? <Badge variant="outline" className="simulation-badge">模拟</Badge> : <LiveBadge device={device} />}</td></tr>)}</tbody></table></div>
}
