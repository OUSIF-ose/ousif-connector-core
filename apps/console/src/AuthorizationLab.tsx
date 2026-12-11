import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowUpDown, CheckCircle2, CircleOff, KeyRound, Link2, Loader2, Network, Plus, RotateCcw, ShieldCheck, Waypoints, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api, post } from './api'
import type { Device } from './types'

type Authorization = {
  authorization_id: string; device_id: string; subject: string; access_mode: string; status: string
  capabilities: string[]; expires_at: string; profile_digest: string; signature_state: string
  trust_state: string; boot_sequence: number; max_offline_seconds: number; simulation: boolean
}
type Decision = { check_id: string; authorization_id: string; device_id: string; operator_id: string; allow: boolean; reason: string | null; message: string; action: string | null; evidence_type: string; receipt_id?: string }
type Domain = { domain_id: string; name: string; scene_id: string; members: { device_id: string; role: string; authorization_id: string; operator_id: string }[] }
type Execution = { execution_id: string; state: string; executed: boolean; evidence_type?: string; live_devices_connected: boolean; decisions: Decision[] }
type Candidate = { adapter_id: string; vendor: string; model_id: string; protocol: string; state: string; dispatch_enabled: boolean }
type Plan = { plan_id: string; state: string; eligible_device_ids: string[]; authorization_required: boolean; execution_granted: boolean; candidates: { device_id: string; access_mode: string }[] }
type Props = { devices: Device[]; onFeedback: (message: string) => void; onError: (message: string) => void; onChanged: () => void }
const X2 = 'sim-agibot-x2-01'
const D1 = 'sim-agibot-d1-ultra-01'
const unique = (prefix: string) => `${prefix}-${globalThis.crypto?.randomUUID?.() || Date.now()}`
const split = (value: string) => value.split(/[,，]/).map((item) => item.trim()).filter(Boolean)
const time = () => new Date().toISOString()

export default function AuthorizationLab({ devices, onFeedback, onError, onChanged }: Props) {
  const [authorizations, setAuthorizations] = useState<Authorization[]>([])
  const [domains, setDomains] = useState<Domain[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [deviceId, setDeviceId] = useState(X2)
  const [operatorId, setOperatorId] = useState('operator.demo')
  const [actions, setActions] = useState('status.query, speech.play')
  const [decision, setDecision] = useState<Decision | null>(null)
  const [execution, setExecution] = useState<Execution | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [busy, setBusy] = useState('')
  const [taskSystem, setTaskSystem] = useState('city-ops-demo')
  const [model, setModel] = useState({ vendor: '', model_id: '', protocol: 'HTTPS / JSON', version: '1.0.0' })
  const selected = authorizations.find((item) => item.authorization_id === selectedId)

  const load = useCallback(async () => {
    try {
      const [authList, domainList, candidateList] = await Promise.all([api<Authorization[]>('/authorizations'), api<Domain[]>('/coordination-domains'), api<Candidate[]>('/model-adapters')])
      setAuthorizations(authList); setDomains(domainList); setCandidates(candidateList)
      if (!selectedId && authList[0]) setSelectedId(authList[0].authorization_id)
    } catch (cause) { onError(cause instanceof Error ? cause.message : '授权数据读取失败') }
  }, [onError, selectedId])
  useEffect(() => { void load() }, [load])
  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name)
    try { await action(); onChanged() } catch (cause) { onError(cause instanceof Error ? cause.message : '操作失败') } finally { setBusy('') }
  }
  const issue = (event: FormEvent) => {
    event.preventDefault()
    void run('issue', async () => {
      const auth = await post<Authorization>('/authorizations', { device_id: deviceId, operator_id: operatorId, capabilities: split(actions), max_clock_skew_ms: 5000 })
      setSelectedId(auth.authorization_id); await load()
      onFeedback(`已签发模拟授权 ${auth.authorization_id}；不是正式认证或实机授权`)
    })
  }
  const verify = () => {
    if (!selected) return
    void run('verify', async () => {
      const now = time()
      const result = await post<Decision>(`/authorizations/${selected.authorization_id}/verify`, { device_id: selected.device_id, operator_id: selected.subject, mode: 'offline', action: selected.capabilities[0], device_time: now, revocation_observed_at: now, nonce: unique('browser-offline'), boot_sequence: selected.boot_sequence })
      setDecision(result)
      onFeedback(result.allow ? `离线模拟判定允许；检查 ${result.check_id} 已记录，恢复联网后必须复核` : `离线模拟判定拒绝：${result.reason}`)
    })
  }
  const reconnect = () => {
    if (!selected) return
    void run('reconnect', async () => {
      const result = await post<Decision>(`/authorizations/${selected.authorization_id}/verify`, { device_id: selected.device_id, operator_id: selected.subject, mode: 'online', reconnected: true })
      setDecision(result); await load(); onFeedback('已重新读取在线模拟状态并更新在线锚点；未执行任何实机操作')
    })
  }
  const revoke = () => {
    if (!selected) return
    void run('revoke', async () => {
      await post(`/authorizations/${selected.authorization_id}/revoke`, { operator_id: selected.subject })
      const result = await post<Decision>(`/authorizations/${selected.authorization_id}/verify`, { device_id: selected.device_id, operator_id: selected.subject, mode: 'online' })
      setDecision(result); await load(); onFeedback('模拟授权已撤销；后续在线及离线新业务均应拒绝')
    })
  }
  const coordinate = () => void run('coordinate', async () => {
    const [commander, performer] = await Promise.all([
      post<Authorization>('/authorizations', { device_id: X2, operator_id: 'operator.x2', capabilities: ['scene.inspect', 'speech.play', 'pose.perform'], max_clock_skew_ms: 5000 }),
      post<Authorization>('/authorizations', { device_id: D1, operator_id: 'operator.d1', capabilities: ['performance.jump', 'performance.backflip', 'performance.forward', 'performance.backward', 'performance.circle'], max_clock_skew_ms: 5000 }),
    ])
    const domain = await post<Domain>('/coordination-domains', { name: '马戏表演 · 离线策略协同', scene_id: 'S4', operator_id: 'operator.demo', work_zone: { zone_id: 'sim-zone-s4', coordinate_frame: 'SIMULATION_LOCAL', geometry: { type: 'SIMULATED_RECTANGLE', width_m: 8, height_m: 8 } }, members: [{ device_id: X2, role: 'COMMANDER', authorization_id: commander.authorization_id }, { device_id: D1, role: 'PERFORMER', authorization_id: performer.authorization_id }] })
    const now = time()
    const common = { device_time: now, revocation_observed_at: now, boot_sequence: 1 }
    const result = await post<Execution>(`/coordination-domains/${domain.domain_id}/execute`, { mode: 'offline', receipts: [{ ...common, device_id: X2, action: 'speech.play', nonce: unique('x2-circus') }, { ...common, device_id: D1, action: 'performance.jump', nonce: unique('d1-circus') }] })
    setExecution(result); await load()
    onFeedback(result.executed ? `模拟离线协同 ${result.execution_id} 已记录；没有连接或控制真实设备` : '离线协同被拒绝，请查看每个成员的判定原因')
  })
  const submitPlan = (event: FormEvent) => {
    event.preventDefault()
    void run('plan', async () => {
      const result = await post<Plan>('/northbound/tasks', { task_system_id: taskSystem, operator_id: 'operator.dispatch', scene_id: 'S4', required_actions: ['status.query'], access_mode: 'offline' })
      setPlan(result); onFeedback(`北向计划 ${result.plan_id} 已生成；候选不等于执行授权`)
    })
  }
  const registerModel = (event: FormEvent) => {
    event.preventDefault()
    void run('model', async () => {
      const result = await post<Candidate>('/model-adapters', { ...model, operator_id: 'operator.integrator', capabilities: ['状态读取'], actions: ['status.query'] })
      await load(); onFeedback(`候选适配器 ${result.adapter_id} 已登记为 REVIEW_REQUIRED；连接与控制保持禁用`)
    })
  }

  return <div className="view-stack">
    <section className="section-intro"><p className="section-kicker">TRUST BOUNDARIES · NORTHBOUND / SOUTHBOUND</p><h2>先明确授权边界，再讨论设备协同</h2><p>陌生设备通过中台取得模拟授权；具备模拟适配能力的设备可在冻结策略内离线协同，未适配设备保留 CONNECTOR_RELAY 路径。离线签名不能证明远端未撤销，恢复联网后必须重新校验。</p></section>
    <div className="auth-flow"><div><KeyRound /><strong>01 · 授权</strong><span>设备＋操作员＋Profile 摘要</span></div><div><ShieldCheck /><strong>02 · 离线判定</strong><span>白名单＋时限＋防重放</span></div><div><RotateCcw /><strong>03 · 联网复核</strong><span>撤销状态＋新在线锚点</span></div><div><Waypoints /><strong>04 · 证据留痕</strong><span>每台设备独立判定和审计</span></div></div>
    <div className="lab-two-column">
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">SIMULATED AUTHORIZATION</p><h3>签发与验证</h3></div><Badge variant="outline" className="simulation-badge">SIMULATED_UNTRUSTED</Badge></div>
        <form className="compact-form" onSubmit={issue}><label>设备<select value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>{devices.filter((item) => item.gate_state === 'OPERATION_READY').map((item) => <option key={item.device_id} value={item.device_id}>{item.name}</option>)}</select></label><label>操作员 ID<input required value={operatorId} onChange={(event) => setOperatorId(event.target.value)} /></label><label>动作白名单<input required value={actions} onChange={(event) => setActions(event.target.value)} /></label><Button className="primary-action" disabled={!!busy}>{busy === 'issue' ? <Loader2 className="spin" /> : <Plus />}签发模拟授权</Button></form>
        {selected ? <div className="authorization-detail"><div><span>当前授权</span><code>{selected.authorization_id}</code></div><dl><div><dt>设备</dt><dd>{selected.device_id}</dd></div><div><dt>操作员</dt><dd>{selected.subject}</dd></div><div><dt>接入模式</dt><dd>{selected.access_mode}</dd></div><div><dt>最长离线</dt><dd>{selected.max_offline_seconds} 秒</dd></div></dl><div className="button-row"><Button variant="outline" onClick={verify} disabled={!!busy || selected.status !== 'ACTIVE'}><ShieldCheck />执行离线判定</Button><Button variant="outline" onClick={reconnect} disabled={!!busy}><RotateCcw />恢复联网复核</Button><Button variant="outline" onClick={revoke} disabled={!!busy || selected.status !== 'ACTIVE'}><CircleOff />撤销授权</Button></div></div> : <p className="form-note">请先签发或从下方选择一条模拟授权。</p>}
        {decision && <div className={`decision-result ${decision.allow ? 'allowed' : 'denied'}`} role="status">{decision.allow ? <CheckCircle2 /> : <XCircle />}<div><strong>{decision.allow ? 'ALLOW · 仅模拟策略允许' : `DENY · ${decision.reason}`}</strong><p>{decision.message}</p><code>{decision.check_id}</code><small>{decision.device_id} · {decision.operator_id} · {decision.evidence_type}</small></div></div>}
      </section>
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">OFFLINE COORDINATION</p><h3>马戏表演 · X2 指挥／D1 表演</h3></div><Link2 /></div><p className="panel-copy">一键分别签发两台设备授权，创建模拟作业围栏，并验证 X2 语音指令与 D1 跳跃的离线协同策略。此入口不替代原马戏场景的 18 项模拟任务。</p><div className="coordination-diagram"><div><strong>灵犀 X2</strong><span>COMMANDER · operator.x2</span><code>speech.play</code></div><ArrowUpDown /><div><strong>D1 Ultra</strong><span>PERFORMER · operator.d1</span><code>performance.jump</code></div></div><Button className="primary-action" onClick={coordinate} disabled={!!busy}>{busy === 'coordinate' ? <Loader2 className="spin" /> : <Waypoints />}创建并执行离线协同</Button>
        {execution && <div className="execution-ledger"><strong>{execution.state} · {execution.execution_id}</strong><span>{execution.evidence_type || 'SIMULATED_POLICY_DECISION'} · 真实设备连接：{String(execution.live_devices_connected)}</span>{execution.decisions.map((item, index) => <div key={`${item.check_id}-${index}`}><code>{item.device_id || '协同域'}</code><Badge variant="outline" className={item.allow ? 'simulation-badge' : 'danger-badge'}>{item.allow ? 'ALLOW' : item.reason}</Badge><small>{item.operator_id} · {item.action || '成员完整性'}</small></div>)}</div>}
      </section>
    </div>
    <section className="panel table-panel"><div className="panel-head"><div><p className="section-kicker">AUTHORIZATION LEDGER</p><h3>设备授权账本 · {authorizations.length} 条</h3></div><Badge variant="outline">协同域 {domains.length} 个</Badge></div><div className="table-wrap"><table><thead><tr><th>选择</th><th>设备 / 操作员</th><th>模式</th><th>状态</th><th>Profile 摘要</th><th>到期时间</th></tr></thead><tbody>{authorizations.map((item) => <tr key={item.authorization_id}><td><Button size="sm" variant="outline" aria-label={`选择授权 ${item.authorization_id}`} onClick={() => { setSelectedId(item.authorization_id); setDecision(null) }}>选择</Button></td><td><strong>{item.device_id}</strong><small className="table-sub">{item.subject}</small></td><td><code>{item.access_mode}</code></td><td>{item.status}</td><td><code>{item.profile_digest.slice(0, 12)}…</code></td><td>{new Date(item.expires_at).toLocaleString('zh-CN', { hour12: false })}</td></tr>)}</tbody></table></div></section>
    <div className="lab-two-column"><section className="panel"><div className="panel-head"><div><p className="section-kicker">NORTHBOUND TASK PLAN</p><h3>北向任务系统能力计划</h3></div><Network /></div><form className="compact-form" onSubmit={submitPlan}><label>任务系统 ID<input required value={taskSystem} onChange={(event) => setTaskSystem(event.target.value)} /></label><p className="form-note">场景 S4 · 必需能力 status.query · 离线模式 · 操作员 operator.dispatch</p><Button variant="outline" disabled={!!busy}>生成北向任务计划</Button></form>{plan && <div className="plan-result"><strong>{plan.state} · {plan.plan_id}</strong><p>可进入下一步授权的设备：{plan.eligible_device_ids.join('、') || '无'}</p><small>仍需授权：{String(plan.authorization_required)} · 已授予执行：{String(plan.execution_granted)}</small><div className="tags">{plan.candidates.map((item) => <span key={item.device_id}>{item.device_id} / {item.access_mode}</span>)}</div></div>}</section>
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">SOUTHBOUND MODEL REGISTRY</p><h3>新型号候选适配器</h3></div><Plus /></div><form className="compact-form" onSubmit={registerModel}><div className="form-grid"><label>厂商<input required value={model.vendor} onChange={(event) => setModel({ ...model, vendor: event.target.value })} /></label><label>型号<input required value={model.model_id} onChange={(event) => setModel({ ...model, model_id: event.target.value })} /></label><label>协议<input required value={model.protocol} onChange={(event) => setModel({ ...model, protocol: event.target.value })} /></label><label>版本<input required value={model.version} onChange={(event) => setModel({ ...model, version: event.target.value })} /></label></div><Button variant="outline" disabled={!!busy}>登记待审核适配器</Button></form>{candidates.slice(0, 3).map((item) => <div className="candidate-row" key={item.adapter_id}><code>{item.adapter_id}</code><span>{item.protocol}</span><Badge variant="outline">{item.state} · 控制禁用</Badge></div>)}</section></div>
  </div>
}
