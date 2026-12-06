import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowLeft, ArrowRight, Bot, Check, CheckCircle2, ChevronRight, CircleDot,
  Cpu, Download, FileJson, Link2, Loader2, Network, Plus, Server, ShieldCheck,
  Trash2, Waypoints, XCircle,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api, post } from './api'

type ParameterType = 'string' | 'number' | 'boolean' | 'enum'
type ParameterValue = string | number | boolean
interface ParameterDefinition {
  key: string
  label: string
  type: ParameterType
  required: boolean
  default?: ParameterValue
  options?: string[]
  description?: string
}
interface DeviceType {
  type_id: string
  label: string
  device_class: string
  adapter_id: string
  actions: string[]
  roles: string[]
  parameters: ParameterDefinition[]
  custom: boolean
}
interface SceneRole {
  id: string
  label: string
  probe_action: string
  device_types: string[]
}
interface SceneDefinition { id: string; name: string; participants: string[]; roles: SceneRole[] }
interface Catalog {
  profile_version: string
  device_types: DeviceType[]
  scenes: SceneDefinition[]
  discovery: { profile_path: string; trust_directory: string; cache_directory: string; logical_uri: string; note: string }
  gate_flow: string[]
  trust_notice: string
}
interface CheckItem { code: string; status: 'PASS' | 'FAIL' | 'WARN'; detail: string; evidence_type: string }
interface DeviceProfile {
  profile_id: string
  profile_version: string
  device: { device_id: string; name: string; device_type: string }
  capabilities: { actions: string[] }
  interfaces: { adapter_id: string; endpoint: string; transport: string }
  collaboration: { roles: string[] }
  security: { trust_state: string }
}
interface OnboardingSession {
  session_id: string
  state: string
  device_id: string
  name: string
  device_type: string
  profile: DeviceProfile
  profile_digest: string
  simulation: true
  live_device_authorized: false
  checks: CheckItem[]
  self_check?: { status: string; mode: string; boot_id: string } | null
  connectivity?: { state: string; rtt_ms: number; observed_at: string } | null
  scene_evidence?: {
    scene: string; role: string; probe_action: string; probe_task_id: string; probe_state: string
    scene_task_count: number; scene_task_ids: string[]; live_devices_connected: boolean
    participants: { device_id: string; state: string }[]
  } | null
}
interface Props {
  onFeedback: (message: string) => void
  onError: (message: string) => void
  onChanged: () => void
  onNavigate: (view: string) => void
}
interface CustomParameter extends ParameterDefinition { optionsText?: string }

const STEPS = ['设备类型', 'Profile 参数', '启动自检', '连通验证', '场景协同', '准入与运行']
const STATE_STEP: Record<string, number> = {
  PROFILE_DECLARED: 3, SELF_CHECK_FAILED: 3, SELF_CHECK_PASSED: 4,
  CONNECTIVITY_VERIFIED: 5, SCENE_FAILED: 5, SCENE_VERIFIED: 6,
}
const splitValues = (value: string) => value.split(/[,，]/).map((item) => item.trim()).filter(Boolean)

function downloadJson(value: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function CheckList({ checks }: { checks: CheckItem[] }) {
  if (!checks.length) return <div className="empty compact"><CircleDot size={22} /><p>尚未执行自检；请选择线上或离线模式。</p></div>
  return <ul className="check-list">{checks.map((check) => <li key={check.code} className={`check-${check.status.toLowerCase()}`}>
    {check.status === 'PASS' ? <CheckCircle2 /> : check.status === 'FAIL' ? <XCircle /> : <ShieldCheck />}
    <div><strong>{check.code}<Badge variant="outline">{check.status}</Badge></strong><p>{check.detail}</p><small>{check.evidence_type}</small></div>
  </li>)}</ul>
}

export default function OnboardingLab({ onFeedback, onError, onChanged, onNavigate }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [typeId, setTypeId] = useState('ousif.ugv')
  const [step, setStep] = useState(1)
  const [session, setSession] = useState<OnboardingSession | null>(null)
  const [busy, setBusy] = useState('')
  const [customOpen, setCustomOpen] = useState(false)
  const [custom, setCustom] = useState({ type_id: 'custom.', label: '', device_class: 'ROBOT', actions: 'status.query, safety.stop', roles: 'OBSERVER' })
  const [customParameters, setCustomParameters] = useState<CustomParameter[]>([])
  const [form, setForm] = useState({ device_id: '', name: '', vendor: '', model: '', serial_ref: '', firmware_version: '' })
  const [parameters, setParameters] = useState<Record<string, ParameterValue>>({})
  const [mode, setMode] = useState<'online' | 'offline'>('online')
  const [fault, setFault] = useState('NONE')
  const [scene, setScene] = useState('S1')
  const [role, setRole] = useState('GROUND')

  useEffect(() => {
    api<Catalog>('/onboarding/catalog').then((value) => {
      setCatalog(value)
      const initial = value.device_types.find((item) => item.type_id === 'ousif.ugv')
      if (initial) setParameters(Object.fromEntries(initial.parameters.map((parameter) => [parameter.key, parameter.default ?? (parameter.type === 'boolean' ? false : '')])))
    }).catch((cause) => onError(cause instanceof Error ? cause.message : '接入目录读取失败'))
  }, [onError])

  const selectedType = useMemo(() => catalog?.device_types.find((item) => item.type_id === typeId) || null, [catalog, typeId])
  const selectedScene = catalog?.scenes.find((item) => item.id === scene)
  const availableRoles = useMemo(() => selectedScene?.roles.filter((item) =>
    (item.device_types.includes('*') || item.device_types.includes(session?.profile.device.device_type || '')) &&
    session?.profile.collaboration.roles.includes(item.id)) || [], [selectedScene, session])
  const unlocked = session ? Math.max(STATE_STEP[session.state] || 3, 2) : 2

  useEffect(() => {
    if (availableRoles.length && !availableRoles.some((item) => item.id === role)) setRole(availableRoles[0].id)
  }, [availableRoles, role])

  const chooseType = (id: string) => {
    if (session) return
    const type = catalog?.device_types.find((item) => item.type_id === id)
    setTypeId(id)
    if (type) setParameters(Object.fromEntries(type.parameters.map((parameter) => [parameter.key, parameter.default ?? (parameter.type === 'boolean' ? false : '')])))
  }
  const updateCustomParameter = (index: number, patch: Partial<CustomParameter>) => {
    setCustomParameters((current) => current.map((item, position) => position === index ? { ...item, ...patch } : item))
  }
  const createType = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('custom-type')
    try {
      const type = await post<DeviceType>('/onboarding/device-types', {
        ...custom, actions: splitValues(custom.actions), roles: splitValues(custom.roles),
        parameters: customParameters.map(({ optionsText, ...parameter }) => ({ ...parameter, options: parameter.type === 'enum' ? splitValues(optionsText || '') : undefined })),
      })
      setCatalog((current) => current ? { ...current, device_types: [...current.device_types, type] } : current)
      setCustomOpen(false)
      setTypeId(type.type_id)
      setParameters(Object.fromEntries(type.parameters.map((parameter) => [parameter.key, parameter.default ?? (parameter.type === 'boolean' ? false : '')])))
      onFeedback(`自定义设备类型 ${type.type_id} 已保存，并生成必选／可选参数表`)
    } catch (cause) { onError(cause instanceof Error ? cause.message : '自定义类型保存失败') }
    finally { setBusy('') }
  }
  const createSession = async (event: FormEvent) => {
    event.preventDefault()
    if (session) { setStep(3); return }
    if (!selectedType) return
    setBusy('session')
    try {
      const normalized = Object.fromEntries(selectedType.parameters.map((parameter) => {
        const value = parameters[parameter.key]
        return [parameter.key, parameter.type === 'number' && value !== '' ? Number(value) : value]
      }))
      const created = await post<OnboardingSession>('/onboarding/sessions', { ...form, device_type: selectedType.type_id, parameters: normalized })
      setSession(created)
      setStep(3)
      onChanged()
      onFeedback(`Profile ${created.profile.profile_id} 已生成，SHA-256 摘要为 ${created.profile_digest.slice(0, 12)}…；尚未取得可信授权`)
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'Profile 创建失败') }
    finally { setBusy('') }
  }
  const runSelfCheck = async () => {
    if (!session) return
    setBusy('self-check')
    try {
      const checked = await post<OnboardingSession>(`/onboarding/sessions/${session.session_id}/self-check`, { mode, fault })
      setSession(checked)
      onChanged()
      if (checked.state === 'SELF_CHECK_PASSED') onFeedback(`${mode === 'online' ? '线上' : '离线'}自检完成；WARN 不代表失败，真实可信授权仍未签发`)
      else onError('自检存在 FAIL 项，已阻断连通验证；请处理失败项后重新自检')
    } catch (cause) { onError(cause instanceof Error ? cause.message : '启动自检失败') }
    finally { setBusy('') }
  }
  const runConnectivity = async () => {
    if (!session) return
    setBusy('connectivity')
    try {
      const connected = await post<OnboardingSession>(`/onboarding/sessions/${session.session_id}/connectivity`)
      setSession(connected)
      onChanged()
      onFeedback(`模拟适配器连接健康，实测处理往返 ${connected.connectivity?.rtt_ms} ms；未连接真实设备`)
    } catch (cause) { onError(cause instanceof Error ? cause.message : '连通验证失败') }
    finally { setBusy('') }
  }
  const runScenario = async () => {
    if (!session) return
    setBusy('scenario')
    try {
      const verified = await post<OnboardingSession>(`/onboarding/sessions/${session.session_id}/scenario-check`, { scene, role })
      setSession(verified)
      setStep(6)
      onChanged()
      onFeedback(`${scene} 协同调试完成：新设备动作与 ${verified.scene_evidence?.scene_task_count} 项场景任务均已形成模拟终态证据`)
    } catch (cause) { onError(cause instanceof Error ? cause.message : '场景协同调试失败') }
    finally { setBusy('') }
  }
  const reset = () => {
    setSession(null); setStep(1); setForm({ device_id: '', name: '', vendor: '', model: '', serial_ref: '', firmware_version: '' })
    setFault('NONE'); setMode('online')
  }

  if (!catalog) return <div className="loading"><Loader2 className="spin" size={26} /><p>正在读取设备类型、Profile 版本与协同场景目录…</p></div>

  return <div className="view-stack onboarding-lab">
    <section className="section-intro onboarding-intro"><p className="section-kicker">DEVICE PROFILE · CONTROLLED ONBOARDING</p><h2>从一份设备声明，到可审计的场景接入</h2><p>Profile 描述设备“声明能做什么”；中台通过自检、连接和场景证据验证“当前可以做什么”。公开环境仅运行模拟适配器，真实授权仍需独立审批。</p></section>
    <ol className="onboarding-steps" aria-label="新设备接入六步流程">{STEPS.map((label, index) => {
      const number = index + 1
      return <li key={label} className={step === number ? 'active' : number < step ? 'complete' : ''}><button type="button" onClick={() => setStep(number)} disabled={number > unlocked} aria-current={step === number ? 'step' : undefined}><span>{number < step ? <Check size={15} /> : number}</span><strong>{label}</strong></button></li>
    })}</ol>
    <div className="trust-notice"><ShieldCheck size={20} /><div><strong>声明、验证、授权严格分离</strong><p>{catalog.trust_notice}</p></div><a href="https://github.com/OUSIF-ose/ousif-docs/blob/main/DEVICE_PROFILE_ONBOARDING.md" target="_blank" rel="noreferrer">CR-014 标准候选<ArrowRight size={14} /></a></div>

    {step === 1 && <section className="panel onboarding-stage"><div className="panel-head"><div><p className="section-kicker">STEP 1 · DEVICE TYPE</p><h3>选择设备类型，或定义新的类型</h3><p>类型决定标准动作、协同角色以及必选／可选参数；后续仍可绑定厂商适配器。</p></div><Button variant="outline" onClick={() => setCustomOpen(!customOpen)} disabled={!!session}><Plus />{customOpen ? '收起自定义' : '新建设备类型'}</Button></div>
      <div className="device-type-grid" role="group" aria-label="设备类型选择">{catalog.device_types.map((type) => <button type="button" key={type.type_id} className={typeId === type.type_id ? 'selected' : ''} aria-pressed={typeId === type.type_id} onClick={() => chooseType(type.type_id)} disabled={!!session}><Bot size={20} /><strong>{type.label}</strong><code>{type.device_class}</code><small>{type.actions.length} 项动作 · {type.parameters.filter((parameter) => parameter.required).length} 项必选{type.custom ? ' · 自定义' : ''}</small></button>)}</div>
      {customOpen && <form className="custom-type-form" onSubmit={createType}><div className="subsection-head"><div><h4>自定义设备类型</h4><p>通用心跳、时钟、安全和离线参数自动继承；这里只添加该类型特有的参数。</p></div><Badge variant="outline">仅绑定通用模拟适配器</Badge></div>
        <div className="form-grid four"><label>类型 ID<input required value={custom.type_id} onChange={(event) => setCustom({ ...custom, type_id: event.target.value })} pattern="custom\.[a-z][a-z0-9_]{1,48}" placeholder="custom.my_robot" /></label><label>显示名称<input required value={custom.label} onChange={(event) => setCustom({ ...custom, label: event.target.value })} placeholder="例如：巡检机器人" /></label><label>设备种类<input required value={custom.device_class} onChange={(event) => setCustom({ ...custom, device_class: event.target.value.toUpperCase() })} pattern="[A-Z][A-Z_]{1,31}" /></label><label>协同角色<input required value={custom.roles} onChange={(event) => setCustom({ ...custom, roles: event.target.value.toUpperCase() })} placeholder="OBSERVER, GROUND" /></label></div>
        <label>标准动作（逗号分隔）<input required value={custom.actions} onChange={(event) => setCustom({ ...custom, actions: event.target.value })} /></label>
        <div className="parameter-builder"><div className="subsection-head"><h4>类型扩展参数</h4><Button type="button" variant="outline" onClick={() => setCustomParameters([...customParameters, { key: '', label: '', type: 'string', required: false }])}><Plus />添加参数项</Button></div>
          {!customParameters.length && <p className="form-note">暂无扩展参数；可以直接保存，或添加参数以生成动态表单。</p>}
          {customParameters.map((parameter, index) => <div className="parameter-row" key={index}><input aria-label={`自定义参数 ${index + 1} 键`} required value={parameter.key} onChange={(event) => updateCustomParameter(index, { key: event.target.value })} placeholder="参数键，如 max_depth_m" /><input aria-label={`自定义参数 ${index + 1} 名称`} required value={parameter.label} onChange={(event) => updateCustomParameter(index, { label: event.target.value })} placeholder="显示名称" /><select aria-label={`自定义参数 ${index + 1} 类型`} value={parameter.type} onChange={(event) => updateCustomParameter(index, { type: event.target.value as ParameterType })}><option value="string">文本</option><option value="number">数值</option><option value="boolean">布尔</option><option value="enum">枚举</option></select>{parameter.type === 'enum' && <input aria-label={`自定义参数 ${index + 1} 枚举`} required value={parameter.optionsText || ''} onChange={(event) => updateCustomParameter(index, { optionsText: event.target.value })} placeholder="枚举值，逗号分隔" />}<label className="required-check"><input type="checkbox" checked={parameter.required} onChange={(event) => updateCustomParameter(index, { required: event.target.checked })} />必选</label><Button type="button" variant="outline" onClick={() => setCustomParameters(customParameters.filter((_, position) => position !== index))} aria-label={`删除参数 ${index + 1}`}><Trash2 /></Button></div>)}
        </div><Button type="submit" className="primary-action" disabled={!!busy}>{busy === 'custom-type' ? <Loader2 className="spin" /> : <Check />}保存并选择类型</Button>
      </form>}
      <div className="stage-actions"><span>{selectedType ? `${selectedType.type_id} · ${selectedType.roles.join(' / ')}` : '请选择类型'}</span><Button className="primary-action" onClick={() => setStep(2)} disabled={!selectedType || customOpen}>下一步：填写 Profile<ArrowRight /></Button></div>
    </section>}

    {step === 2 && selectedType && <section className="panel onboarding-stage"><div className="panel-head"><div><p className="section-kicker">STEP 2 · PROFILE PARAMETERS</p><h3>{selectedType.label} · 实例与对接参数</h3><p>带 * 为类型必选参数。Profile 不保存口令、Token、私钥或业务密码。</p></div><Badge variant="outline">{catalog.profile_version}</Badge></div>
      <form onSubmit={createSession}><div className="form-grid three"><label>设备实例 ID *<input required value={form.device_id} onChange={(event) => setForm({ ...form, device_id: event.target.value })} placeholder="sim-my-device-01" pattern="[A-Za-z0-9][A-Za-z0-9_.:\-]{0,127}" /></label><label>设备名称 *<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：园区巡检车 01" /></label><label>厂商<input value={form.vendor} onChange={(event) => setForm({ ...form, vendor: event.target.value })} /></label><label>型号<input value={form.model} onChange={(event) => setForm({ ...form, model: event.target.value })} /></label><label>序列号受控引用<input value={form.serial_ref} onChange={(event) => setForm({ ...form, serial_ref: event.target.value })} placeholder="只填引用，不填敏感凭据" /></label><label>固件版本<input value={form.firmware_version} onChange={(event) => setForm({ ...form, firmware_version: event.target.value })} /></label></div>
        <h4 className="parameter-section-title">对接参数</h4><div className="form-grid three">{selectedType.parameters.map((parameter) => <label key={parameter.key}>{parameter.label}{parameter.required ? ' *' : '（可选）'}<code>{parameter.key}</code>{parameter.type === 'boolean' ? <select value={String(parameters[parameter.key])} onChange={(event) => setParameters({ ...parameters, [parameter.key]: event.target.value === 'true' })}><option value="true">是 / true</option><option value="false">否 / false</option></select> : parameter.type === 'enum' ? <select required={parameter.required} value={String(parameters[parameter.key] ?? '')} onChange={(event) => setParameters({ ...parameters, [parameter.key]: event.target.value })}>{parameter.options?.map((option) => <option key={option}>{option}</option>)}</select> : <input type={parameter.type === 'number' ? 'number' : 'text'} step="any" required={parameter.required} value={String(parameters[parameter.key] ?? '')} onChange={(event) => setParameters({ ...parameters, [parameter.key]: event.target.value })} />}</label>)}</div>
        <div className="profile-location"><FileJson size={22} /><div><strong>{catalog.discovery.profile_path}</strong><p>{catalog.discovery.note}</p><code>{catalog.discovery.logical_uri}</code></div></div>
        <div className="stage-actions"><Button type="button" variant="outline" onClick={() => setStep(1)}><ArrowLeft />返回类型选择</Button><Button type="submit" className="primary-action" disabled={!!busy}>{busy === 'session' ? <Loader2 className="spin" /> : <FileJson />}{session ? '继续当前接入会话' : '生成 Profile 并创建会话'}</Button></div>
      </form>
    </section>}

    {step === 3 && session && <section className="panel onboarding-stage"><div className="panel-head"><div><p className="section-kicker">STEP 3 · BOOT SELF-CHECK</p><h3>启动时先自检，再允许连接</h3><p>离线自检可在无平台连接时完成；离线通过不授予新增在线权限。</p></div><Button variant="outline" onClick={() => downloadJson(session.profile, `${session.device_id}.device-profile.json`)}><Download />下载 Profile</Button></div>
      <div className="session-identity"><div><span>设备</span><strong>{session.name}</strong><code>{session.device_id}</code></div><div><span>Profile</span><strong>{session.profile.profile_id}</strong><code>SHA-256 / {session.profile_digest}</code></div><div><span>可信状态</span><strong className="amber-text">{session.profile.security.trust_state}</strong><code>摘要不是签名或授权</code></div></div>
      <div className="self-check-controls"><fieldset><legend>自检模式</legend><label><input type="radio" name="check-mode" checked={mode === 'online'} onChange={() => setMode('online')} />线上自检</label><label><input type="radio" name="check-mode" checked={mode === 'offline'} onChange={() => setMode('offline')} />离线自检</label></fieldset><label>故障注入<select value={fault} onChange={(event) => setFault(event.target.value)}><option value="NONE">无故障</option><option value="PROFILE_READABLE">Profile 启动读取失败</option><option value="LOCAL_SAFETY">本地安全面未就绪</option><option value="TIME_SYNC">时间同步异常</option></select></label><Button className="primary-action" onClick={runSelfCheck} disabled={!!busy}>{busy === 'self-check' ? <Loader2 className="spin" /> : <ShieldCheck />}执行{mode === 'online' ? '线上' : '离线'}自检</Button></div>
      <CheckList checks={session.checks} />
      <div className="stage-actions"><Button variant="outline" onClick={() => setStep(2)}><ArrowLeft />核对 Profile</Button><Button className="primary-action" onClick={() => setStep(4)} disabled={session.state !== 'SELF_CHECK_PASSED'}>下一步：连通验证<ArrowRight /></Button></div>
    </section>}

    {step === 4 && session && <section className="panel onboarding-stage"><div className="panel-head"><div><p className="section-kicker">STEP 4 · CONNECTIVITY</p><h3>把 Profile、适配器和中台连接状态放在同一视图</h3><p>测量当前模拟适配器的真实处理结果；不会向 Profile 中的 endpoint 发起真实设备连接。</p></div><Badge variant="outline">SIMULATION ONLY</Badge></div>
      <div className="connection-topology"><div className="topology-node"><Cpu /><strong>{session.device_id}</strong><small>Profile / {session.profile.profile_version}</small><Badge variant="outline">已声明</Badge></div><ChevronRight /><div className={session.connectivity ? 'topology-node connected' : 'topology-node'}><Network /><strong>{session.profile.interfaces.adapter_id}</strong><small>{session.profile.interfaces.transport} · {session.profile.interfaces.endpoint}</small><Badge variant="outline">{session.connectivity ? '模拟已连接' : '待验证'}</Badge></div><ChevronRight /><div className={session.connectivity ? 'topology-node connected' : 'topology-node'}><Server /><strong>OUSIF 连接器中台</strong><small>目录 · 功能池 · 协同中心</small><Badge variant="outline">{session.connectivity ? 'TECH_IDENTIFIED' : '未登记'}</Badge></div></div>
      {session.connectivity && <div className="result-strip"><span>连接状态<strong>{session.connectivity.state}</strong></span><span>实测处理往返<strong>{session.connectivity.rtt_ms} ms</strong></span><span>真实设备<strong>0</strong></span><span>观测时间<strong>{new Date(session.connectivity.observed_at).toLocaleTimeString('zh-CN', { hour12: false })}</strong></span></div>}
      <div className="stage-actions"><Button variant="outline" onClick={() => setStep(3)}><ArrowLeft />返回自检</Button><div className="action-group"><Button variant="outline" onClick={runConnectivity} disabled={!!busy}>{busy === 'connectivity' ? <Loader2 className="spin" /> : <Link2 />}执行模拟连通验证</Button><Button className="primary-action" onClick={() => setStep(5)} disabled={!session.connectivity}>下一步：场景协同<ArrowRight /></Button></div></div>
    </section>}

    {step === 5 && session && <section className="panel onboarding-stage"><div className="panel-head"><div><p className="section-kicker">STEP 5 · COLLABORATIVE DEBUGGING</p><h3>与场景系统及其他设备一起联调</h3><p>平台校验角色和动作声明，实际创建新设备探测事务及场景内既有设备的协同任务。</p></div><Waypoints size={24} /></div>
      <div className="scene-selectors"><label>协同场景<select value={scene} onChange={(event) => setScene(event.target.value)}>{catalog.scenes.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}</select></label><label>新设备协同角色<select value={role} onChange={(event) => setRole(event.target.value)}>{availableRoles.map((item) => <option key={item.id} value={item.id}>{item.label} / {item.id}</option>)}</select></label><div><span>角色探测动作</span><code>{availableRoles.find((item) => item.id === role)?.probe_action || '无可用角色'}</code></div></div>
      <div className="scene-debug-graph"><div className={session.scene_evidence ? 'scene-node candidate verified' : 'scene-node candidate'}><Cpu /><strong>{session.device_id}</strong><small>新设备 · {role}</small><span>{session.scene_evidence ? session.scene_evidence.probe_state : '待探测'}</span></div><div className="scene-node system"><Waypoints /><strong>{selectedScene?.id} · {selectedScene?.name}</strong><small>场景系统／协同中心</small><span>{session.scene_evidence ? `${session.scene_evidence.scene_task_count} 项场景任务` : '待编排'}</span></div>{selectedScene?.participants.map((participant) => <div className={session.scene_evidence ? 'scene-node verified' : 'scene-node'} key={participant}><Bot /><strong>{participant}</strong><small>既有模拟设备</small><span>{session.scene_evidence?.participants.find((item) => item.device_id === participant)?.state || '待连接'}</span></div>)}</div>
      <div className="stage-actions"><Button variant="outline" onClick={() => setStep(4)}><ArrowLeft />返回连通</Button><Button className="primary-action" onClick={runScenario} disabled={!!busy || !availableRoles.length}>{busy === 'scenario' ? <Loader2 className="spin" /> : <Waypoints />}运行协同调试</Button></div>
    </section>}

    {step === 6 && session?.scene_evidence && <section className="panel onboarding-stage"><div className="panel-head"><div><p className="section-kicker">STEP 6 · ADMISSION AND OPERATION</p><h3>模拟接入证据已闭环，实机准入继续走独立门禁</h3><p>当前设备已进入模拟 OPERATION_READY；任何真实设备仍需逐级核验，不能沿用模拟授权。</p></div><Badge variant="outline" className="simulation-badge">模拟已验证</Badge></div>
      <div className="completion-hero"><CheckCircle2 size={34} /><div><strong>{session.name} · {session.scene_evidence.scene}</strong><p>角色 {session.scene_evidence.role} · {session.scene_evidence.probe_action} · {session.scene_evidence.probe_state}</p><code>{session.scene_evidence.probe_task_id}</code></div><span>真实设备已连接<strong>0</strong></span></div>
      <ol className="admission-gates">{[
        ['技术身份', 'TECH_IDENTIFIED', '实机须完成 mTLS、设备证明、证书有效期与吊销检查'],
        ['能力核验', 'CAPABILITY_VERIFIED', '当前只有模拟能力证据，实机须核对功能簇、版本与性能'],
        ['监管就绪', 'REGULATORY_READY', '按设备与场景核验法定／运营前置引用，不由 OUSIF 替代审批'],
        ['场景授权', 'SCENE_AUTHORIZED', '当前为模拟场景；实机须取得有权主体授权并绑定区域和时间窗'],
        ['运行就绪', 'OPERATION_READY', '仅在全部证据有效时进入；自检失效、授权回收或离线即出池'],
      ].map(([label, state, description], index) => <li key={state}><span>{index + 1}</span><div><strong>{label}<code>{state}</code></strong><p>{description}</p></div></li>)}</ol>
      <div className="stage-actions"><Button variant="outline" onClick={reset}><Plus />再接入一台设备</Button><div className="action-group"><Button variant="outline" onClick={() => downloadJson(session, `${session.device_id}.onboarding-evidence.json`)}><Download />下载接入证据包</Button><Button className="primary-action" onClick={() => onNavigate('tasks')}>打开指令工作台<ArrowRight /></Button></div></div>
    </section>}
  </div>
}
