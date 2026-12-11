import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Activity, CheckCircle2, ClipboardCheck, FileCheck2, FilePlus2, Loader2, Plus, Send, ShieldAlert, ShieldCheck, UserRound } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api, post } from './api'
import type { Device } from './types'

type RiskEvent = { event_id: string; event_type: string; occurred_at: string; device_id: string; operator_id: string; operator_role: string; severity: number; description: string; assessment_id: string | null; evidence_type: string; evidence: { evidence_id: string; evidence_type: string }[] }
type Assessment = { assessment_id: string; event_id: string; score: number; band: string; rule_id: string; rule_version: string; recommended_action: string; requires_human_review: boolean; evidence_type: string }
type Mitigation = { action_id: string; event_id: string; device_id: string; operator_id: string; action_type: string; state: string; due_at: string; completed_by: string | null; evidence_id: string | null }
type Policy = { policy_id: string; insurer_id: string; product: string; verification_state: string; effective_from: string; effective_to: string; device_ids: string[]; coverage: string[] }
type Coverage = { check_id: string; eligible_for_review: boolean; state: string; reasons: string[]; coverage_determined: boolean; liability_determined: boolean; evidence_type: string }
type Claim = { claim_id: string; policy_id: string; event_ids: string[]; claimant_operator_id: string; status: string; evidence_manifest_digest: string; insurer_decision: string; submission_receipt?: { receipt_id: string; state: string } | null; live_insurer_connection: boolean }
type Catalog = { event_types: string[]; formula: string; rule: { rule_id: string; version: string } }
type Provider = { insurer_id: string; name: string; connection_mode: string; live_connection: boolean }
type Props = { devices: Device[]; onFeedback: (message: string) => void; onError: (message: string) => void; onChanged: () => void }
const unique = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString()

export default function RiskLab({ devices, onFeedback, onError, onChanged }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [events, setEvents] = useState<RiskEvent[]>([])
  const [mitigations, setMitigations] = useState<Mitigation[]>([])
  const [policies, setPolicies] = useState<Policy[]>([])
  const [claims, setClaims] = useState<Claim[]>([])
  const [providers, setProviders] = useState<Provider[]>([])
  const [selectedEventId, setSelectedEventId] = useState('')
  const [selectedPolicyId, setSelectedPolicyId] = useState('')
  const [assessment, setAssessment] = useState<Assessment | null>(null)
  const [coverage, setCoverage] = useState<Coverage | null>(null)
  const [claim, setClaim] = useState<Claim | null>(null)
  const [busy, setBusy] = useState('')
  const [eventForm, setEventForm] = useState({ event_id: unique('risk-web'), event_type: 'NEAR_MISS', occurred_at: iso(-1000), device_id: 'sim-agibot-d1-ultra-01', operator_id: 'operator.safety', severity: 3, exposure: 0.3, vulnerability: 0.2, uncertainty: 0.2, description: '模拟近失事件：表演区域内需要复核设备间距', evidence_id: unique('evidence-web') })
  const [policyForm, setPolicyForm] = useState({ policy_id: unique('SIM-POLICY'), product: '无人系统风险减量模拟条款', effective_from: iso(-86400000), effective_to: iso(86400000), coverage: 'NEAR_MISS, DEVICE_FAULT', terms_version: 'SIM-1.0' })
  const selectedEvent = events.find((item) => item.event_id === selectedEventId)

  const load = useCallback(async () => {
    try {
      const [rule, eventList, mitigationList, policyList, claimList, providerList] = await Promise.all([api<Catalog>('/risk/catalog'), api<RiskEvent[]>('/risk/events'), api<Mitigation[]>('/risk/mitigations'), api<Policy[]>('/insurance/policies'), api<Claim[]>('/insurance/claims'), api<Provider[]>('/insurance/providers')])
      setCatalog(rule); setEvents(eventList); setMitigations(mitigationList); setPolicies(policyList); setClaims(claimList); setProviders(providerList)
      if (!selectedEventId && eventList[0]) setSelectedEventId(eventList[0].event_id)
      if (!selectedPolicyId && policyList[0]) setSelectedPolicyId(policyList[0].policy_id)
      return { events: eventList }
    } catch (cause) { onError(cause instanceof Error ? cause.message : '风险数据读取失败'); return null }
  }, [onError, selectedEventId, selectedPolicyId])
  useEffect(() => { void load() }, [load])
  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name)
    try { await action(); onChanged() } catch (cause) { onError(cause instanceof Error ? cause.message : '风险操作失败') } finally { setBusy('') }
  }
  const createEvent = (event: FormEvent) => {
    event.preventDefault()
    void run('event', async () => {
      const result = await post<RiskEvent>('/risk/events', { ...eventForm, operator_role: 'SAFETY_OFFICER', source: 'SIMULATOR', severity: Number(eventForm.severity), exposure: Number(eventForm.exposure), vulnerability: Number(eventForm.vulnerability), uncertainty: Number(eventForm.uncertainty), zone: { zone_id: 'sim-zone-s4' }, evidence: [{ evidence_id: eventForm.evidence_id, evidence_type: 'SIMULATED_OPERATOR_REPORT', source: 'SIMULATED_DECLARATION' }] })
      setSelectedEventId(result.event_id); setAssessment(null); setCoverage(null); setClaim(null); await load()
      onFeedback(`风险事件 ${result.event_id} 已绑定设备、操作员和模拟证据`)
    })
  }
  const assess = () => {
    if (!selectedEvent) return
    void run('assess', async () => {
      const result = await post<Assessment>(`/risk/events/${selectedEvent.event_id}/assess`, { operator_id: selectedEvent.operator_id })
      setAssessment(result); await load(); onFeedback(`演示评分 ${result.score} / ${result.band}；规则 ${result.rule_id}@${result.rule_version}，不是精算结论`)
    })
  }
  const mitigate = () => {
    if (!selectedEvent) return
    void run('mitigate', async () => {
      await post<Mitigation>('/risk/mitigations', { event_id: selectedEvent.event_id, action_type: 'CHECK_DEVICE', operator_id: selectedEvent.operator_id, operator_role: 'SAFETY_OFFICER', due_at: iso(3600000) })
      await load(); onFeedback(`已为事件 ${selectedEvent.event_id} 创建模拟减量核查任务`)
    })
  }
  const complete = (item: Mitigation) => void run(`complete-${item.action_id}`, async () => {
    await post(`/risk/mitigations/${item.action_id}/complete`, { completed_by: item.operator_id, result: '模拟完成减量核查；实机证据需由现场负责人另行确认', evidence_id: unique('mitigation-evidence') })
    await load(); onFeedback(`减量措施 ${item.action_id} 已登记模拟完成证据`)
  })
  const createPolicy = (event: FormEvent) => {
    event.preventDefault()
    void run('policy', async () => {
      const result = await post<Policy>('/insurance/policies', { ...policyForm, insurer_id: 'SIM-INSURER-01', device_ids: [eventForm.device_id], coverage: policyForm.coverage.split(/[,，]/).map((item) => item.trim()).filter(Boolean), jurisdiction: 'SIMULATION_ONLY', document_ref: `simulation://policy/${policyForm.policy_id}`, operator_id: eventForm.operator_id })
      setSelectedPolicyId(result.policy_id); await load(); onFeedback(`模拟保单 ${result.policy_id} 已登记；未连接保险公司，条款状态 SIMULATED_UNVERIFIED`)
    })
  }
  const check = () => {
    if (!selectedEvent || !selectedPolicyId) return
    void run('coverage', async () => {
      const result = await post<Coverage>('/insurance/coverage/check', { policy_id: selectedPolicyId, event_id: selectedEvent.event_id, device_id: selectedEvent.device_id, operator_id: selectedEvent.operator_id })
      setCoverage(result); onFeedback(result.eligible_for_review ? '仅满足模拟人工审核的前置范围条件，不代表保险责任成立' : `模拟范围预核对不通过：${result.reasons.join('、')}`)
    })
  }
  const createClaim = () => {
    if (!selectedEvent || !selectedPolicyId) return
    void run('claim', async () => {
      const result = await post<Claim>('/insurance/claims', { policy_id: selectedPolicyId, event_ids: [selectedEvent.event_id], claimant_operator_id: selectedEvent.operator_id })
      setClaim(result); await load(); onFeedback(`报案材料 ${result.claim_id} 已生成，证据清单摘要 ${result.evidence_manifest_digest.slice(0, 12)}…`)
    })
  }
  const submitClaim = () => {
    if (!claim) return
    void run('submit', async () => {
      const result = await post<Claim>(`/insurance/claims/${claim.claim_id}/submit`, { operator_id: claim.claimant_operator_id })
      setClaim(result); await load(); onFeedback(`模拟提交回执 ${result.submission_receipt?.receipt_id}；等待人工审核，没有真实保险受理或理赔结论`)
    })
  }

  return <div className="view-stack">
    <section className="section-intro"><p className="section-kicker">RISK REDUCTION · EVIDENCE BEFORE DECISIONS</p><h2>让每一次风险减量，都能回到事件、操作员和设备</h2><p>独立风险减量库保存事件、演示评分、减量任务与证据清单。保险接口仅连接 SIM-INSURER-01 模拟审核方，不做自动承保、费率、责任或赔付判断。</p></section>
    <div className="risk-ribbon"><ShieldAlert /><div><strong>演示规则 {catalog?.rule.rule_id}@{catalog?.rule.version}</strong><code>{catalog?.formula}</code></div><Badge variant="outline" className="simulation-badge">非精算模型 · 不直接控制设备</Badge></div>
    <div className="risk-workflow-grid">
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">01 · RISK EVENT</p><h3>登记风险事件</h3></div><Activity /></div><form className="compact-form risk-event-form" onSubmit={createEvent}><div className="form-grid"><label>事件 ID<input required value={eventForm.event_id} onChange={(event) => setEventForm({ ...eventForm, event_id: event.target.value })} /></label><label>事件类型<select value={eventForm.event_type} onChange={(event) => setEventForm({ ...eventForm, event_type: event.target.value })}>{catalog?.event_types.map((item) => <option key={item}>{item}</option>)}</select></label><label>设备<select value={eventForm.device_id} onChange={(event) => setEventForm({ ...eventForm, device_id: event.target.value })}>{devices.map((item) => <option key={item.device_id} value={item.device_id}>{item.name}</option>)}</select></label><label>操作员 ID<input required value={eventForm.operator_id} onChange={(event) => setEventForm({ ...eventForm, operator_id: event.target.value })} /></label><label>发生时间（ISO）<input required value={eventForm.occurred_at} onChange={(event) => setEventForm({ ...eventForm, occurred_at: event.target.value })} /></label><label>严重度（1–5）<input type="number" min="1" max="5" required value={eventForm.severity} onChange={(event) => setEventForm({ ...eventForm, severity: Number(event.target.value) })} /></label><label>暴露度（0–1）<input type="number" min="0" max="1" step="0.1" required value={eventForm.exposure} onChange={(event) => setEventForm({ ...eventForm, exposure: Number(event.target.value) })} /></label><label>脆弱性（0–1）<input type="number" min="0" max="1" step="0.1" required value={eventForm.vulnerability} onChange={(event) => setEventForm({ ...eventForm, vulnerability: Number(event.target.value) })} /></label><label>不确定性（0–1）<input type="number" min="0" max="1" step="0.1" required value={eventForm.uncertainty} onChange={(event) => setEventForm({ ...eventForm, uncertainty: Number(event.target.value) })} /></label><label>模拟证据 ID<input required value={eventForm.evidence_id} onChange={(event) => setEventForm({ ...eventForm, evidence_id: event.target.value })} /></label></div><label>事件描述<textarea required rows={3} value={eventForm.description} onChange={(event) => setEventForm({ ...eventForm, description: event.target.value })} /></label><p className="form-note">操作员角色 SAFETY_OFFICER · 作业区域 sim-zone-s4 · 证据类型 SIMULATED_OPERATOR_REPORT</p><Button className="primary-action" disabled={!!busy}>{busy === 'event' ? <Loader2 className="spin" /> : <Plus />}登记模拟风险事件</Button></form></section>
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">02 · ASSESS & MITIGATE</p><h3>评估与减量闭环</h3></div><ClipboardCheck /></div><label>选择事件<select value={selectedEventId} onChange={(event) => { setSelectedEventId(event.target.value); setAssessment(null); setCoverage(null); setClaim(null) }}><option value="">请选择已登记事件</option>{events.map((item) => <option key={item.event_id} value={item.event_id}>{item.event_id} / {item.device_id}</option>)}</select></label>{selectedEvent ? <div className="event-identity"><div><UserRound /><strong>{selectedEvent.operator_id}</strong><span>{selectedEvent.operator_role}</span></div><p>{selectedEvent.description}</p><small>{selectedEvent.device_id} · {selectedEvent.event_type} · {selectedEvent.evidence_type}</small></div> : <p className="form-note">先登记一条风险事件。</p>}<div className="button-row"><Button variant="outline" onClick={assess} disabled={!!busy || !selectedEvent}><ShieldCheck />执行演示评分</Button><Button variant="outline" onClick={mitigate} disabled={!!busy || !selectedEvent?.assessment_id}><Plus />创建减量任务</Button></div>{assessment && <div className="assessment-result"><strong>{assessment.score}<small> / 100 · {assessment.band}</small></strong><p>{assessment.recommended_action} · {assessment.rule_id}@{assessment.rule_version}</p><span>{assessment.assessment_id} · {assessment.evidence_type}</span></div>}<div className="mitigation-list">{mitigations.filter((item) => item.event_id === selectedEventId).map((item) => <article key={item.action_id}><div><strong>{item.action_type}</strong><code>{item.action_id}</code><small>{item.device_id} · 负责人 {item.operator_id}</small></div>{item.state === 'OPEN' ? <Button size="sm" variant="outline" onClick={() => complete(item)} disabled={!!busy}>登记模拟完成</Button> : <Badge variant="outline" className="simulation-badge"><CheckCircle2 />{item.state}</Badge>}<span>{item.evidence_id || `期限 ${new Date(item.due_at).toLocaleString('zh-CN', { hour12: false })}`}</span></article>)}</div></section>
    </div>
    <section className="panel table-panel"><div className="panel-head"><div><p className="section-kicker">RISK EVENT LEDGER</p><h3>风险事件与证据 · {events.length} 条</h3></div><Badge variant="outline">减量任务 {mitigations.length} 项</Badge></div><div className="table-wrap"><table><thead><tr><th>事件 / 类型</th><th>设备</th><th>操作员</th><th>证据</th><th>评估</th><th>发生时间</th></tr></thead><tbody>{events.map((item) => <tr key={item.event_id}><td><strong>{item.event_id}</strong><small className="table-sub">{item.event_type}</small></td><td>{item.device_id}</td><td>{item.operator_id}</td><td><code>{item.evidence[0]?.evidence_id || item.evidence_type}</code></td><td>{item.assessment_id ? <code>{item.assessment_id}</code> : '待评估'}</td><td>{new Date(item.occurred_at).toLocaleString('zh-CN', { hour12: false })}</td></tr>)}</tbody></table></div></section>
    <div className="insurance-grid">
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">03 · SIMULATED POLICY</p><h3>设备保单接口档案</h3></div><FilePlus2 /></div><form className="compact-form" onSubmit={createPolicy}><div className="form-grid"><label>模拟保单 ID<input required value={policyForm.policy_id} onChange={(event) => setPolicyForm({ ...policyForm, policy_id: event.target.value })} /></label><label>产品名称<input required value={policyForm.product} onChange={(event) => setPolicyForm({ ...policyForm, product: event.target.value })} /></label><label>生效时间（ISO）<input required value={policyForm.effective_from} onChange={(event) => setPolicyForm({ ...policyForm, effective_from: event.target.value })} /></label><label>终止时间（ISO）<input required value={policyForm.effective_to} onChange={(event) => setPolicyForm({ ...policyForm, effective_to: event.target.value })} /></label></div><label>覆盖事件类型<input required value={policyForm.coverage} onChange={(event) => setPolicyForm({ ...policyForm, coverage: event.target.value })} /></label><p className="form-note">保险方 SIM-INSURER-01 · 设备 {eventForm.device_id} · 条款 {policyForm.terms_version} · 操作员 {eventForm.operator_id}</p><Button variant="outline" disabled={!!busy}><Plus />登记模拟保单</Button></form><label>选择模拟保单<select value={selectedPolicyId} onChange={(event) => { setSelectedPolicyId(event.target.value); setCoverage(null); setClaim(null) }}><option value="">请选择</option>{policies.map((item) => <option key={item.policy_id} value={item.policy_id}>{item.policy_id} / {item.device_ids.join('、')}</option>)}</select></label><Button className="primary-action" onClick={check} disabled={!!busy || !selectedEvent || !selectedPolicyId}><FileCheck2 />执行覆盖范围预核对</Button>{coverage && <div className={`decision-result ${coverage.eligible_for_review ? 'allowed' : 'denied'}`}><strong>{coverage.state}</strong><p>{coverage.eligible_for_review ? '仅可进入模拟人工审核；未确定保险责任。' : coverage.reasons.join('、')}</p><code>{coverage.check_id}</code><small>{coverage.evidence_type}</small></div>}</section>
      <section className="panel"><div className="panel-head"><div><p className="section-kicker">04 · EVIDENCE SUBMISSION</p><h3>报案材料与模拟提交</h3></div><Send /></div><div className="provider-card"><ShieldCheck /><div><strong>{providers[0]?.name || 'SIM-INSURER-01'}</strong><span>{providers[0]?.connection_mode || 'SIMULATED'} · 真实连接：{String(providers[0]?.live_connection ?? false)}</span></div></div><p className="panel-copy">创建材料前，所选事件必须完成演示评分；提交前逐事件核对保单有效期、设备范围和事件类型。最终状态只表示模拟材料等待人工审核。</p><Button variant="outline" onClick={createClaim} disabled={!!busy || !selectedEvent?.assessment_id || !selectedPolicyId}><FilePlus2 />生成报案材料</Button>{claim && <div className="claim-result"><dl><div><dt>材料 ID</dt><dd><code>{claim.claim_id}</code></dd></div><div><dt>操作员</dt><dd>{claim.claimant_operator_id}</dd></div><div><dt>证据清单摘要</dt><dd><code>{claim.evidence_manifest_digest}</code></dd></div><div><dt>保险方决定</dt><dd>{claim.insurer_decision}</dd></div></dl>{claim.submission_receipt ? <Badge variant="outline" className="simulation-badge">{claim.submission_receipt.state} · {claim.status}</Badge> : <Button className="primary-action" onClick={submitClaim} disabled={!!busy}>{busy === 'submit' ? <Loader2 className="spin" /> : <Send />}模拟提交保险审核</Button>}</div>}<div className="claim-history">{claims.slice(0, 3).map((item) => <div key={item.claim_id}><code>{item.claim_id}</code><span>{item.status}</span><small>{item.insurer_decision}</small></div>)}</div></section>
    </div>
  </div>
}
