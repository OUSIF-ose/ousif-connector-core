import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import Papa from 'papaparse'
import { Activity, Building2, CheckCircle2, ClipboardCheck, Database, Download, FileCheck2, Link2, Loader2, Package, Plus, ShieldCheck, Upload, UserRound, Wrench } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api, post } from './api'
import type { Device } from './types'

type Row = Record<string, unknown>
type Field = { name: string; label: string; kind?: 'text' | 'number' | 'select' | 'textarea'; options?: string[]; required?: boolean }
type Props = { devices: Device[]; onFeedback: (message: string) => void; onError: (message: string) => void; onChanged: () => void }
type Data = {
  organizations: Row[]; models: Row[]; assets: Row[]; components: Row[]; instances: Row[]; operators: Row[]; credentials: Row[];
  observations: Row[]; inspections: Row[]; maintenance: Row[]; plans: Row[]; products: Row[]; links: Row[]; batches: Row[]; interventions: Row[]; policies: Row[]; providers: Row[];
}
const EMPTY: Data = { organizations: [], models: [], assets: [], components: [], instances: [], operators: [], credentials: [], observations: [], inspections: [], maintenance: [], plans: [], products: [], links: [], batches: [], interventions: [], policies: [], providers: [] }
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString()
const id = (prefix: string) => `${prefix}-${Date.now()}`
const split = (value: unknown) => String(value || '').split(/[|]/).map((item) => item.trim()).filter(Boolean)
const text = (value: unknown) => String(value ?? '')
const json = (value: unknown) => JSON.parse(text(value) || '{}') as unknown

function RecordForm({ title, icon: Icon, fields, initial, submit, onSubmit, note, busy }: { title: string; icon: typeof Building2; fields: Field[]; initial: Row; submit: string; onSubmit: (values: Row) => Promise<void>; note: string; busy: boolean }) {
  const [values, setValues] = useState(initial)
  const submitForm = (event: FormEvent) => { event.preventDefault(); void onSubmit(values) }
  return <section className="panel record-panel"><div className="panel-head"><div><h3>{title}</h3></div><Icon /></div><form className="compact-form" onSubmit={submitForm}><div className="form-grid">{fields.map((field) => <label key={field.name}>{field.label}{field.kind === 'select' ? <select required={field.required !== false} value={text(values[field.name])} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}><option value="">请选择</option>{field.options?.map((option) => <option key={option} value={option}>{option}</option>)}</select> : field.kind === 'textarea' ? <textarea rows={2} required={field.required !== false} value={text(values[field.name])} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} /> : <input type={field.kind === 'number' ? 'number' : 'text'} required={field.required !== false} value={text(values[field.name])} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} />}</label>)}</div><p className="form-note">{note}</p><Button type="submit" variant="outline" disabled={busy}>{busy ? <Loader2 className="spin" /> : <Plus />}{submit}</Button></form></section>
}
function FieldValue({ label, value }: { label: string; value: unknown }) { return <div><span>{label}</span><strong>{text(value) || '—'}</strong></div> }
function rows(value: unknown): Row[] { return Array.isArray(value) ? value as Row[] : [] }
const TABS = [
  { id: 'overview', label: '生态总览', icon: Database }, { id: 'assets', label: '资产与零部件', icon: Package },
  { id: 'operations', label: '运行与检测', icon: Activity }, { id: 'maintenance', label: '维保与服务', icon: Wrench },
  { id: 'insurance', label: '保险协同', icon: ShieldCheck }, { id: 'imports', label: '导入中心', icon: Upload },
]
const IMPORT_HEADERS: Record<string, string[]> = {
  organizations: ['organization_id', 'legal_name', 'display_name', 'role', 'registration_ref'],
  models: ['model_id', 'oem_org_id', 'model_name', 'asset_class', 'specifications'],
  assets: ['asset_id', 'model_id', 'device_id', 'owner_org_id', 'serial_ref', 'lifecycle_state'],
  component_models: ['component_model_id', 'component_type', 'model_name', 'manufacturer_org_id', 'origin_state', 'certification_state', 'specifications'],
  component_instances: ['instance_id', 'component_model_id', 'serial_ref', 'lot_ref'],
  operators: ['operator_id', 'organization_id', 'display_alias', 'subject_ref', 'role', 'privacy_notice_ref', 'data_purpose', 'retention_until'],
  credentials: ['credential_id', 'subject_type', 'subject_id', 'credential_type', 'issuer', 'valid_from', 'valid_until', 'verification_state', 'evidence_ref', 'scope'],
  observations: ['observation_id', 'asset_id', 'operator_id', 'observed_at', 'control_mode', 'health_state', 'battery_percent', 'readings', 'evidence_ref'],
  inspections: ['inspection_id', 'asset_id', 'organization_id', 'report_type', 'standard_refs', 'result', 'findings', 'issued_at', 'verification_state', 'evidence_ref'],
  service_plans: ['plan_id', 'provider_org_id', 'plan_type', 'asset_ids', 'valid_from', 'valid_until', 'entitlements', 'verification_state', 'document_ref'],
  insurance_products: ['product_id', 'insurer_org_id', 'broker_org_id', 'product_code', 'product_name', 'coverage', 'terms_version', 'effective_from', 'effective_to', 'review_state', 'document_ref'],
  partner_links: ['link_id', 'from_org_id', 'to_org_id', 'relation_type', 'agreement_ref', 'valid_from', 'valid_until', 'verification_state'],
}

export default function InsurancePlatform({ devices, onFeedback, onError, onChanged }: Props) {
  const [tab, setTab] = useState('overview')
  const [catalog, setCatalog] = useState<Row>({})
  const [overview, setOverview] = useState<Row>({})
  const [data, setData] = useState<Data>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [dossier, setDossier] = useState<Row | null>(null)
  const [selectedAsset, setSelectedAsset] = useState('')
  const [riskOperator, setRiskOperator] = useState('operator.safety')
  const [importResource, setImportResource] = useState('assets')
  const [importRows, setImportRows] = useState<Row[]>([])
  const [importFileName, setImportFileName] = useState('')
  const [importPreview, setImportPreview] = useState<Row | null>(null)
  const [validatedContent, setValidatedContent] = useState('')
  const [importResult, setImportResult] = useState<Row | null>(null)

  const load = useCallback(async () => {
    try {
      const result = await api<Row>('/insurance/platform/bootstrap')
      setCatalog((result.catalog || {}) as Row); setOverview((result.overview || {}) as Row)
      setData({
        organizations: rows(result.organizations), models: rows(result.models), assets: rows(result.assets), components: rows(result.components),
        instances: rows(result.component_instances), operators: rows(result.operators), credentials: rows(result.credentials), observations: rows(result.observations),
        inspections: rows(result.inspections), maintenance: rows(result.maintenance), plans: rows(result.service_plans), products: rows(result.insurance_products),
        links: rows(result.partner_links), batches: rows(result.import_batches), interventions: rows(result.interventions), policies: rows(result.policies), providers: rows(result.providers),
      })
    } catch (cause) { onError(cause instanceof Error ? cause.message : '保险中台数据读取失败') }
  }, [onError])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!selectedAsset) { setDossier(null); return }
    void api<Row>(`/insurance/platform/assets/${encodeURIComponent(selectedAsset)}/dossier`).then(setDossier).catch((cause) => onError(cause instanceof Error ? cause.message : '设备档案读取失败'))
  }, [selectedAsset, onError])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try { await action(); await load(); onChanged() } catch (cause) { onError(cause instanceof Error ? cause.message : '保险中台操作失败') } finally { setBusy(false) }
  }
  const submit = (path: string, values: Row, message: string, transform: (value: Row) => unknown = (value) => value) => run(async () => {
    const transformed = transform(values)
    if (!transformed || typeof transformed !== 'object' || Array.isArray(transformed)) throw new Error('提交载荷必须为对象')
    await post(path, { operator_id: riskOperator, created_by: riskOperator, ...transformed }); onFeedback(message)
  })
  const orgOptions = data.organizations.map((item) => text(item.organization_id))
  const orgByRole = (...roles: string[]) => data.organizations.filter((item) => roles.includes(text(item.role))).map((item) => text(item.organization_id))
  const modelOptions = data.models.map((item) => text(item.model_id))
  const assetOptions = data.assets.map((item) => text(item.asset_id))
  const operatorOptions = data.operators.map((item) => text(item.operator_id))
  const componentOptions = data.components.map((item) => text(item.component_model_id))
  const instanceOptions = data.instances.map((item) => text(item.instance_id))
  const assetFields: Field[] = [
    { name: 'asset_id', label: '资产 ID' }, { name: 'model_id', label: '整机型号', kind: 'select', options: modelOptions },
    { name: 'device_id', label: '连接器设备 ID', kind: 'select', options: devices.map((item) => item.device_id), required: false },
    { name: 'owner_org_id', label: '所有／运营机构', kind: 'select', options: orgByRole('OPERATOR', 'OEM', 'FINANCER') },
    { name: 'serial_ref', label: '序列号受控引用' }, { name: 'lifecycle_state', label: '生命周期', kind: 'select', options: ['REGISTERED', 'ACTIVE', 'SUSPENDED', 'UNDER_MAINTENANCE', 'RETIRED'] },
  ]
  const selectAsset = (assetId: string) => {
    setSelectedAsset(assetId)
    window.setTimeout(() => document.getElementById('asset-dossier')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }
  const exportDossier = () => {
    if (!dossier) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(dossier, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = `ousif-asset-dossier-${selectedAsset}.json`; link.click(); URL.revokeObjectURL(url)
    onFeedback('单机档案已导出，内容仅包含当前模拟环境记录')
  }
  const normalizeImport = (row: Row) => {
    const result = { ...row }
    for (const key of ['service_regions', 'asset_ids', 'standard_refs', 'coverage', 'findings']) if (key in result) result[key] = split(result[key])
    for (const key of ['specifications', 'readings']) if (key in result) result[key] = json(result[key])
    if ('entitlements' in result) result.entitlements = json(result.entitlements)
    if ('battery_percent' in result) result.battery_percent = result.battery_percent === '' ? undefined : Number(result.battery_percent)
    return result
  }
  const readCsv = (file?: File) => {
    if (!file) return
    setImportResult(null); setImportPreview(null); setValidatedContent(''); setImportRows([])
    if (file.size > 1024 * 1024) { onError('CSV 文件不得超过 1 MB'); return }
    void file.text().then((content) => {
      const parsed = Papa.parse<Record<string, string>>(content, { header: true, skipEmptyLines: 'greedy', transformHeader: (header) => header.trim().replace(/^\uFEFF/, '') })
      if (parsed.errors.length) { onError(`CSV 解析失败：${parsed.errors[0].message}`); return }
      if (!parsed.data.length || parsed.data.length > 500) { onError('每次导入须为 1–500 条记录'); return }
      const missing = (IMPORT_HEADERS[importResource] || []).filter((header) => !parsed.meta.fields?.includes(header))
      if (missing.length) { onError(`CSV 缺少字段：${missing.join('、')}；请下载当前类型模板`); return }
      const normalized = parsed.data.map((row) => normalizeImport(row))
      setImportRows(normalized); setImportFileName(file.name)
    }).catch((cause) => onError(cause instanceof Error ? cause.message : 'CSV 读取失败'))
  }
  const validateImport = () => run(async () => {
    const result = await post<Row>('/insurance/platform/imports', { resource: importResource, records: importRows, operator_id: riskOperator, dry_run: true })
    setImportPreview(result); setValidatedContent(JSON.stringify(importRows)); setImportResult(result)
    onFeedback(text(result.state) === 'VALIDATED' ? '导入预览校验通过，可以执行正式写入' : '校验存在错误，请逐项修正后重新预览')
  })
  const commitImport = () => run(async () => {
    if (validatedContent !== JSON.stringify(importRows) || text(importPreview?.state) !== 'VALIDATED') throw new Error('内容已变化或尚未通过预览校验')
    const result = await post<Row>('/insurance/platform/imports', { resource: importResource, records: importRows, operator_id: riskOperator, dry_run: false })
    setImportResult(result); setImportPreview(null); setValidatedContent('')
    onFeedback(`正式导入完成：${text(result.state)}；成功 ${text(result.success_count)}，失败 ${text(result.error_count)}`)
  })
  const downloadTemplate = () => {
    const headers = IMPORT_HEADERS[importResource] || []
    const blob = new Blob([`\uFEFF${headers.join(',')}\n`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `ousif-${importResource}-template.csv`; link.click(); URL.revokeObjectURL(url)
  }
  const databaseTables = overview.database && typeof overview.database === 'object' ? Object.entries(((overview.database as Row).tables || {}) as Row) : []
  const openMaintenance = data.maintenance.filter((item) => item.state !== 'COMPLETED' && item.state !== 'CANCELLED')

  return <div className="view-stack insurance-platform">
    <section className="section-intro insurance-intro"><div><p className="section-kicker">OUSIF INSURANCE & RISK REDUCTION</p><h2>保险中台 · 从设备底数到风险减量证据</h2><p>连接主机厂、零部件企业、运营商、保险及经纪机构、检测认证和维保网络。整机、零部件、运行状态与操作者责任进入同一证据链，不将服务权益或模拟评分冒充保险结论。</p></div><Badge variant="outline" className="simulation-badge">模拟协同 · 无真实保险连接</Badge></section>
    <div className="insurance-stat-grid"><div className="tone-org"><Building2 /><span>参与机构</span><strong>{data.organizations.length}</strong></div><div className="tone-asset"><Package /><span>整机资产</span><strong>{data.assets.length}</strong></div><div className="tone-part"><Database /><span>零部件实例</span><strong>{data.instances.length}</strong></div><div className="tone-risk"><Activity /><span>待复核检测</span><strong>{data.inspections.filter((item) => item.result !== 'PASS').length}</strong></div></div>
    <div className="actor-bar"><UserRound /><label>当前责任人 ID<input required value={riskOperator} onChange={(event) => setRiskOperator(event.target.value)} /></label><span>该责任人会随机构、资产、运行、检测、维保、保险及导入操作写入审计。</span></div>
    <div className="insurance-tabs" role="tablist" aria-label="保险中台工作区">{TABS.map((item) => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}><item.icon />{item.label}</button>)}</div>

    {tab === 'overview' && <>
      <div className="insurance-overview-grid"><section className="panel"><div className="panel-head"><h3>五段式业务闭环</h3><FileCheck2 /></div><ol className="insurance-process"><li><strong>主体准入</strong><span>组织、许可证、人员资质与授权目的</span></li><li><strong>设备底数</strong><span>整机型号、资产、零部件型号与实例</span></li><li><strong>运行与维保</strong><span>控制责任、质检、装拆、校准和维修</span></li><li><strong>风险减量</strong><span>复用既有事件、评分、措施和证据</span></li><li><strong>保险协同</strong><span>产品、保单、范围预核对和人工审核</span></li></ol></section><section className="panel"><div className="panel-head"><h3>数据库投影</h3><Database /></div><p className="panel-copy">权威记录与 SQLite 规范化表同步写入；快照恢复后仍保留主体和设备关系。</p><div className="database-counts">{databaseTables.map(([name, value]) => <div key={name}><code>{name}</code><strong>{text(value)}</strong></div>)}</div></section></div>
      <section className="panel"><div className="panel-head"><h3>参与方职责</h3><Building2 /></div><div className="participant-grid"><div><strong>主机厂／无人车／机器人企业</strong><p>型号、整机档案、技术状态、服务计划和召回。</p></div><div><strong>零部件与供应链企业</strong><p>型号、批次、实例、来源、认证状态和维护指引。</p></div><div><strong>运营与操作者</strong><p>运行观察、控制责任、操作资质、异常和整改。</p></div><div><strong>维保与检测认证机构</strong><p>能力范围、检测、维修、校准、残值与报告责任。</p></div><div><strong>保险公司／经纪公司</strong><p>产品、条款版本、保单、范围预核对和人工审核。</p></div><div><strong>平台与监管协同</strong><p>租户隔离、授权、审计、隐私和标准版本管理。</p></div></div></section>
      <RecordForm title="登记参与机构" icon={Building2} busy={busy} submit="登记机构" note="仅登记机构与角色，不代表许可证已核验或合作关系已公开。" fields={[{ name: 'organization_id', label: '机构 ID' }, { name: 'legal_name', label: '机构名称' }, { name: 'display_name', label: '显示名称' }, { name: 'role', label: '机构角色', kind: 'select', options: rows(catalog.organization_roles).map(String) }, { name: 'registration_ref', label: '登记／许可证受控引用', required: false }]} initial={{ organization_id: id('org'), legal_name: '', display_name: '', role: 'OEM', registration_ref: '' }} onSubmit={(values) => submit('/insurance/platform/organizations', values, '机构已登记，可继续建立型号、资质和合作关系')} />
      <section className="panel table-panel"><div className="panel-head"><h3>机构目录</h3><Badge variant="outline">{data.organizations.length} 家</Badge></div><div className="table-wrap"><table><thead><tr><th>机构</th><th>角色</th><th>状态</th><th>登记引用</th><th>创建人</th></tr></thead><tbody>{data.organizations.map((item) => <tr key={text(item.organization_id)}><td><strong>{text(item.display_name)}</strong><small className="table-sub">{text(item.organization_id)}</small></td><td>{text(item.role)}</td><td>{text(item.status)}</td><td>{text(item.registration_ref)}</td><td>{text(item.created_by)}</td></tr>)}</tbody></table></div></section>
    </>}

    {tab === 'assets' && <>
      <div className="insurance-forms"><RecordForm title="整机型号数据库" icon={Package} busy={busy} submit="登记整机型号" note="型号由主机厂负责；规格 JSON 只记录授权技术信息。" fields={[{ name: 'model_id', label: '型号 ID' }, { name: 'oem_org_id', label: '主机厂', kind: 'select', options: orgByRole('OEM') }, { name: 'model_name', label: '型号名称' }, { name: 'asset_class', label: '设备类型', kind: 'select', options: rows(catalog.asset_classes).map(String) }, { name: 'specifications', label: '规格 JSON', kind: 'textarea' }]} initial={{ model_id: id('model'), oem_org_id: '', model_name: '', asset_class: 'UAV', specifications: '{}' }} onSubmit={(values) => submit('/insurance/platform/models', { ...values, specifications: json(values.specifications) }, '整机型号已写入主机厂型号库')} />
        <RecordForm title="整机实例数据库" icon={Package} busy={busy} submit="登记整机资产" note="序列号使用受控引用；关联连接器设备后才能复用现有风险减量闭环。" fields={assetFields} initial={{ asset_id: id('asset'), model_id: '', device_id: '', owner_org_id: '', serial_ref: '', lifecycle_state: 'REGISTERED' }} onSubmit={(values) => submit('/insurance/platform/assets', values, '整机资产已建立一机一档')} />
        <RecordForm title="零部件型号数据库" icon={Database} busy={busy} submit="登记零部件型号" note="来源状态与认证状态分开；Used／第三方／未知均不自动等于不合格。" fields={[{ name: 'component_model_id', label: '零部件型号 ID' }, { name: 'component_type', label: '部件类型', kind: 'select', options: rows(catalog.component_types).map(String) }, { name: 'model_name', label: '部件名称' }, { name: 'manufacturer_org_id', label: '生产企业', kind: 'select', options: orgByRole('COMPONENT_SUPPLIER', 'OEM') }, { name: 'origin_state', label: '来源状态', kind: 'select', options: ['OEM_NEW', 'OEM_USED', 'THIRD_PARTY', 'UNKNOWN'] }, { name: 'certification_state', label: '认证状态', kind: 'select', options: ['CERTIFIED', 'NOT_CERTIFIED', 'EXPIRED', 'REVOKED', 'UNKNOWN'] }, { name: 'specifications', label: '规格 JSON', kind: 'textarea' }]} initial={{ component_model_id: id('component'), component_type: 'BATTERY', model_name: '', manufacturer_org_id: '', origin_state: 'UNKNOWN', certification_state: 'UNKNOWN', specifications: '{}' }} onSubmit={(values) => submit('/insurance/platform/components', { ...values, specifications: json(values.specifications) }, '零部件型号已入库，未自动形成保险费率或认证结论')} />
        <RecordForm title="零部件实例与批次" icon={Database} busy={busy} submit="登记零部件实例" note="每个实例独立关联序列号、批次和后续装拆记录。" fields={[{ name: 'instance_id', label: '实例 ID' }, { name: 'component_model_id', label: '零部件型号', kind: 'select', options: componentOptions }, { name: 'serial_ref', label: '实例序列号引用' }, { name: 'lot_ref', label: '生产批次引用', required: false }]} initial={{ instance_id: id('instance'), component_model_id: '', serial_ref: '', lot_ref: '' }} onSubmit={(values) => submit('/insurance/platform/component-instances', values, '零部件实例已登记')} />
      </div>
      <section className="panel"><div className="panel-head"><h3>零部件装拆与校准记录</h3><ClipboardCheck /></div><RecordForm title="记录装拆／更换／校准" icon={Wrench} busy={busy} submit="写入部件履历" note="每一步记录设备、实例、工单、操作员、校准状态和证据，不覆盖旧履历。" fields={[{ name: 'asset_id', label: '整机资产', kind: 'select', options: assetOptions }, { name: 'instance_id', label: '零部件实例', kind: 'select', options: instanceOptions }, { name: 'work_order_id', label: '维保工单 ID（可空）', required: false }, { name: 'action', label: '动作', kind: 'select', options: ['INSTALL', 'REMOVE', 'REPLACE', 'CALIBRATE', 'INSPECT'] }, { name: 'calibration_state', label: '校准状态', kind: 'select', options: ['NOT_REQUIRED', 'PENDING', 'COMPLETED', 'FAILED', 'UNKNOWN'] }, { name: 'operator_id', label: '操作员 ID' }, { name: 'evidence_ref', label: '证据引用' }]} initial={{ asset_id: '', instance_id: '', work_order_id: '', action: 'INSTALL', calibration_state: 'PENDING', operator_id: 'operator.maintainer', evidence_ref: id('evidence-part') }} onSubmit={(values) => submit('/insurance/platform/component-actions', values, '装拆／校准记录已写入，不删除原履历')} /></section>
      <section className="panel table-panel"><div className="panel-head"><h3>整机资产目录</h3><Badge variant="outline">{data.assets.length} 台</Badge></div><div className="table-wrap"><table><thead><tr><th>资产</th><th>型号</th><th>序列号引用</th><th>连接器设备</th><th>状态</th><th>档案</th></tr></thead><tbody>{data.assets.map((item) => <tr key={text(item.asset_id)}><td>{text(item.asset_id)}</td><td>{text(item.model_id)}</td><td>{text(item.serial_ref)}</td><td>{text(item.device_id)}</td><td>{text(item.lifecycle_state)}</td><td><Button size="sm" variant="outline" onClick={() => selectAsset(text(item.asset_id))}>查看档案</Button></td></tr>)}</tbody></table></div></section>
      <section className="panel" id="asset-dossier"><div className="panel-head"><div><h3>单机档案与证据导出</h3><p>整机、部件、运行、检测、维保、服务计划和风险事件按同一资产读取。</p></div><Button variant="outline" onClick={exportDossier} disabled={!dossier}><Download />导出 JSON</Button></div><label>选择资产<select value={selectedAsset} onChange={(event) => setSelectedAsset(event.target.value)}><option value="">请选择</option>{assetOptions.map((item) => <option key={item}>{item}</option>)}</select></label>{dossier && <div className="dossier-grid"><FieldValue label="型号" value={(dossier.model as Row)?.model_name} /><FieldValue label="序列号引用" value={(dossier.asset as Row)?.serial_ref} /><FieldValue label="装拆记录" value={rows(dossier.installations).length} /><FieldValue label="运行观察" value={rows(dossier.observations).length} /><FieldValue label="检测报告" value={rows(dossier.inspections).length} /><FieldValue label="维保工单" value={rows(dossier.maintenance).length} /><FieldValue label="风险事件" value={rows(dossier.risk_events).length} /><FieldValue label="服务计划" value={rows(dossier.service_plans).length} /></div>}</section>
    </>}

    {tab === 'operations' && <>
      <div className="insurance-forms"><RecordForm title="操作者登记（去标识化）" icon={UserRound} busy={busy} submit="登记操作者" note="不填写身份证号、银行卡、详细住址等不必要个人信息；保留告知、目的和期限。" fields={[{ name: 'operator_id', label: '操作员 ID' }, { name: 'organization_id', label: '所属机构', kind: 'select', options: orgOptions }, { name: 'display_alias', label: '显示别名' }, { name: 'subject_ref', label: '去标识化主体引用' }, { name: 'role', label: '角色', kind: 'select', options: ['PILOT', 'REMOTE_OPERATOR', 'SAFETY_OFFICER', 'MAINTAINER', 'CLAIMS_HANDLER', 'REVIEWER', 'OTHER'] }, { name: 'privacy_notice_ref', label: '隐私告知引用' }, { name: 'data_purpose', label: '数据处理目的' }, { name: 'retention_until', label: '保存截止（ISO）' }]} initial={{ operator_id: id('operator'), organization_id: '', display_alias: '', subject_ref: '', role: 'REMOTE_OPERATOR', privacy_notice_ref: '', data_purpose: '模拟运行责任追溯', retention_until: iso(30 * 86400_000) }} onSubmit={(values) => submit('/insurance/platform/operators', values, '操作者已按去标识化要求登记')} />
        <RecordForm title="资质／证书与能力范围" icon={FileCheck2} busy={busy} submit="登记资质记录" note="DECLARED 是申报，VERIFIED 必须有证据引用；系统不自动认定法定资质。" fields={[{ name: 'credential_id', label: '记录 ID' }, { name: 'subject_type', label: '主体类型', kind: 'select', options: ['ORGANIZATION', 'OPERATOR', 'ASSET', 'COMPONENT_MODEL'] }, { name: 'subject_id', label: '主体 ID' }, { name: 'credential_type', label: '资质类型' }, { name: 'issuer', label: '签发机构' }, { name: 'valid_from', label: '生效（ISO）' }, { name: 'valid_until', label: '失效（ISO）' }, { name: 'verification_state', label: '核验状态', kind: 'select', options: ['DECLARED', 'VERIFIED', 'UNKNOWN', 'EXPIRED', 'REVOKED'] }, { name: 'evidence_ref', label: '证据引用' }, { name: 'scope', label: '能力／适用范围', kind: 'textarea' }]} initial={{ credential_id: id('credential'), subject_type: 'OPERATOR', subject_id: '', credential_type: '', issuer: '', valid_from: iso(-86400_000), valid_until: iso(365 * 86400_000), verification_state: 'DECLARED', evidence_ref: '', scope: '' }} onSubmit={(values) => submit('/insurance/platform/credentials', values, '资质记录已保存，保留能力范围与有效期')} />
        <RecordForm title="运行状态与控制责任" icon={Activity} busy={busy} submit="写入运行观察" note="明确资产、操作员、控制模式、会话、健康状态和证据。" fields={[{ name: 'asset_id', label: '资产', kind: 'select', options: assetOptions }, { name: 'operator_id', label: '操作员', kind: 'select', options: operatorOptions }, { name: 'observed_at', label: '观察时间（ISO）' }, { name: 'control_mode', label: '控制模式', kind: 'select', options: ['AUTONOMOUS', 'MANUAL', 'REMOTE', 'SUPERVISED', 'MAINTENANCE', 'UNKNOWN'] }, { name: 'control_session_id', label: '控制会话 ID', required: false }, { name: 'health_state', label: '健康状态', kind: 'select', options: ['NORMAL', 'WARNING', 'FAULT', 'UNKNOWN'] }, { name: 'battery_percent', label: '电量 %（可空）', kind: 'number', required: false }, { name: 'readings', label: '状态读数 JSON', kind: 'textarea' }, { name: 'evidence_ref', label: '证据引用' }]} initial={{ asset_id: '', operator_id: '', observed_at: iso(), control_mode: 'SUPERVISED', control_session_id: '', health_state: 'NORMAL', battery_percent: '90', readings: '{}', evidence_ref: id('evidence-runtime') }} onSubmit={(values) => submit('/insurance/platform/observations', { ...values, battery_percent: values.battery_percent === '' ? undefined : Number(values.battery_percent), readings: json(values.readings) }, '运行状态与控制责任已记录')} />
        <RecordForm title="检测／质检／事故报告" icon={ClipboardCheck} busy={busy} submit="登记检测报告" note="标准引用、机构能力、结果、有效期和证据分别保存；检测不自动等于责任认定。" fields={[{ name: 'inspection_id', label: '检测／报告 ID' }, { name: 'asset_id', label: '资产', kind: 'select', options: assetOptions }, { name: 'organization_id', label: '检测／认证机构', kind: 'select', options: orgByRole('INSPECTION', 'CERTIFICATION') }, { name: 'report_type', label: '报告类型', kind: 'select', options: ['PRE_OPERATION', 'PERIODIC', 'DAMAGE', 'CALIBRATION', 'CERTIFICATION', 'OTHER'] }, { name: 'standard_refs', label: '标准引用（| 分隔）' }, { name: 'result', label: '结果', kind: 'select', options: ['PASS', 'FAIL', 'CONDITIONAL', 'UNKNOWN'] }, { name: 'findings', label: '发现项（| 分隔）', required: false }, { name: 'issued_at', label: '签发时间（ISO）' }, { name: 'verification_state', label: '核验状态', kind: 'select', options: ['DECLARED', 'VERIFIED', 'UNKNOWN', 'REJECTED'] }, { name: 'evidence_ref', label: '证据引用' }]} initial={{ inspection_id: id('inspection'), asset_id: '', organization_id: '', report_type: 'PRE_OPERATION', standard_refs: 'OUSIF-DEMO-CHECK', result: 'CONDITIONAL', findings: '', issued_at: iso(), verification_state: 'DECLARED', evidence_ref: id('evidence-inspection') }} onSubmit={(values) => submit('/insurance/platform/inspections', { ...values, standard_refs: split(values.standard_refs), findings: split(values.findings) }, '检测报告已登记，可在下方触发风险减量联动')} />
      </div>
      <section className="panel"><div className="panel-head"><div><h3>检测异常 → 既有风险减量库</h3><p>调用既有 RiskEvent、演示评分和 Mitigation，不自动定价、承保或控制设备。</p></div><Link2 /></div><p className="form-note">风险联动使用页面上方“当前责任人”作为操作员。</p><div className="table-wrap"><table><thead><tr><th>报告</th><th>资产</th><th>结果</th><th>核验</th><th>风险联动</th></tr></thead><tbody>{data.inspections.map((item) => <tr key={text(item.inspection_id)}><td>{text(item.inspection_id)}</td><td>{text(item.asset_id)}</td><td>{text(item.result)}</td><td>{text(item.verification_state)}</td><td>{item.risk_intervention_id ? <code>{text(item.risk_intervention_id)}</code> : <Button size="sm" variant="outline" disabled={busy || item.result === 'PASS'} onClick={() => run(async () => { const result = await post<Row>(`/insurance/platform/inspections/${encodeURIComponent(text(item.inspection_id))}/risk-link`, { operator_id: riskOperator }); onFeedback(`已生成风险事件 ${text(result.event_id)} 与减量任务 ${text(result.action_id)}`) })}><Link2 />创建联动</Button>}</td></tr>)}</tbody></table></div></section>
      <section className="panel table-panel"><div className="panel-head"><h3>运行观察记录</h3><Badge variant="outline">{data.observations.length} 条</Badge></div><div className="table-wrap"><table><thead><tr><th>时间</th><th>资产</th><th>操作员</th><th>控制模式</th><th>健康</th><th>电量</th></tr></thead><tbody>{data.observations.map((item) => <tr key={text(item.observation_id)}><td>{text(item.observed_at)}</td><td>{text(item.asset_id)}</td><td>{text(item.operator_id)}</td><td>{text(item.control_mode)}</td><td>{text(item.health_state)}</td><td>{text(item.battery_percent)}</td></tr>)}</tbody></table></div></section>
    </>}

    {tab === 'maintenance' && <>
      <div className="insurance-forms"><RecordForm title="维保工单与残值处置" icon={Wrench} busy={busy} submit="创建维保工单" note="覆盖维修、预防性维护、检测、校准、残值评估和召回；诊断与证据必须明确。" fields={[{ name: 'work_order_id', label: '工单 ID' }, { name: 'asset_id', label: '资产', kind: 'select', options: assetOptions }, { name: 'provider_org_id', label: '维保机构', kind: 'select', options: orgByRole('MAINTAINER', 'OEM') }, { name: 'work_type', label: '工单类型', kind: 'select', options: ['REPAIR', 'PREVENTIVE', 'INSPECTION', 'CALIBRATION', 'RESIDUAL_ASSESSMENT', 'RECALL'] }, { name: 'diagnosis', label: '诊断／工作说明', kind: 'textarea' }, { name: 'evidence_ref', label: '证据引用' }]} initial={{ work_order_id: id('workorder'), asset_id: '', provider_org_id: '', work_type: 'REPAIR', diagnosis: '', evidence_ref: id('evidence-maintenance') }} onSubmit={(values) => submit('/insurance/platform/maintenance', values, '维保工单已创建，可继续记录部件更换与校准')} />
        <RecordForm title="保修／服务计划／维保权益" icon={ShieldCheck} busy={busy} submit="登记服务计划" note="服务合同与保险保单分开；权益可含次数、额度、免赔和适用设备，但不自动确定保险责任。" fields={[{ name: 'plan_id', label: '计划 ID' }, { name: 'provider_org_id', label: '服务提供方', kind: 'select', options: orgByRole('OEM', 'MAINTAINER', 'INSURER') }, { name: 'plan_type', label: '计划类型', kind: 'select', options: ['WARRANTY', 'EXTENDED_WARRANTY', 'SERVICE_CONTRACT', 'INSURANCE_POLICY', 'MAINTENANCE_PACKAGE'] }, { name: 'asset_ids', label: '适用资产（| 分隔）' }, { name: 'valid_from', label: '生效（ISO）' }, { name: 'valid_until', label: '失效（ISO）' }, { name: 'entitlements', label: '权益 JSON 数组', kind: 'textarea' }, { name: 'verification_state', label: '核验状态', kind: 'select', options: ['DECLARED', 'VERIFIED', 'UNKNOWN'] }, { name: 'document_ref', label: '条款／计划文档引用' }]} initial={{ plan_id: id('plan'), provider_org_id: '', plan_type: 'MAINTENANCE_PACKAGE', asset_ids: '', valid_from: iso(-86400_000), valid_until: iso(365 * 86400_000), entitlements: '[{"code":"ANNUAL_INSPECTION","limit_count":1}]', verification_state: 'DECLARED', document_ref: '' }} onSubmit={(values) => submit('/insurance/platform/service-plans', { ...values, asset_ids: split(values.asset_ids), entitlements: json(values.entitlements) }, '服务计划与权益已登记，不与保险责任混写')} />
      </div>
      <section className="panel table-panel"><div className="panel-head"><h3>工单执行与完成证据</h3><Badge variant="outline">待处理 {openMaintenance.length}</Badge></div><div className="table-wrap"><table><thead><tr><th>工单</th><th>资产／机构</th><th>类型</th><th>状态</th><th>校准／残值</th><th>操作</th></tr></thead><tbody>{data.maintenance.map((item) => <tr key={text(item.work_order_id)}><td>{text(item.work_order_id)}</td><td>{text(item.asset_id)}<small className="table-sub">{text(item.provider_org_id)}</small></td><td>{text(item.work_type)}</td><td>{text(item.state)}</td><td>{text(item.calibration_state)} / {text(item.residual_state)}</td><td>{item.state === 'OPEN' ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { await post(`/insurance/platform/maintenance/${encodeURIComponent(text(item.work_order_id))}/complete`, { completed_by: item.operator_id, completion_report: '模拟工单已完成；实机报告须由责任方另行签署', calibration_state: 'COMPLETED', residual_state: 'REUSE', completion_evidence_ref: id('evidence-completion') }); onFeedback(`工单 ${text(item.work_order_id)} 已登记模拟完成证据`) })}><CheckCircle2 />登记模拟完成</Button> : <span>已归档</span>}</td></tr>)}</tbody></table></div></section>
      <section className="panel table-panel"><div className="panel-head"><h3>服务计划目录</h3><Badge variant="outline">{data.plans.length} 项</Badge></div><div className="table-wrap"><table><thead><tr><th>计划</th><th>提供方</th><th>类型</th><th>有效期</th><th>核验</th></tr></thead><tbody>{data.plans.map((item) => <tr key={text(item.plan_id)}><td>{text(item.plan_id)}</td><td>{text(item.provider_org_id)}</td><td>{text(item.plan_type)}</td><td>{text(item.valid_until)}</td><td>{text(item.verification_state)}</td></tr>)}</tbody></table></div></section>
    </>}

    {tab === 'insurance' && <>
      <div className="insurance-forms"><RecordForm title="保险产品与条款版本" icon={ShieldCheck} busy={busy} submit="登记保险产品" note="只建立产品与审核档案，不自动销售、定价、承保或形成监管备案。" fields={[{ name: 'product_id', label: '产品 ID' }, { name: 'insurer_org_id', label: '保险公司', kind: 'select', options: orgByRole('INSURER') }, { name: 'broker_org_id', label: '经纪公司（可空）', kind: 'select', options: orgByRole('BROKER'), required: false }, { name: 'product_code', label: '产品代码' }, { name: 'product_name', label: '产品名称' }, { name: 'coverage', label: '保障类别（| 分隔）' }, { name: 'terms_version', label: '条款版本' }, { name: 'effective_from', label: '生效（ISO）' }, { name: 'effective_to', label: '失效（ISO）' }, { name: 'review_state', label: '内部审核状态', kind: 'select', options: ['DRAFT', 'UNDER_REVIEW', 'PILOT_AUTHORIZED', 'SUSPENDED'] }, { name: 'document_ref', label: '条款文档引用' }]} initial={{ product_id: id('product'), insurer_org_id: '', broker_org_id: '', product_code: '', product_name: '', coverage: 'THIRD_PARTY_LIABILITY', terms_version: 'SIM-1', effective_from: iso(-86400_000), effective_to: iso(365 * 86400_000), review_state: 'UNDER_REVIEW', document_ref: '' }} onSubmit={(values) => submit('/insurance/platform/products', { ...values, coverage: split(values.coverage) }, '保险产品审核档案已保存，监管状态保持 NOT_VERIFIED')} />
        <RecordForm title="保险／经纪／供应链合作网络" icon={Link2} busy={busy} submit="登记合作关系" note="协议引用、合作范围、期限、核验与公开状态分开保存；未公开批准的关系保持 PRIVATE。" fields={[{ name: 'link_id', label: '关系 ID' }, { name: 'from_org_id', label: '主体机构', kind: 'select', options: orgOptions }, { name: 'to_org_id', label: '合作机构', kind: 'select', options: orgOptions }, { name: 'relation_type', label: '关系类型', kind: 'select', options: ['UNDERWRITING', 'BROKERAGE', 'MAINTENANCE', 'INSPECTION', 'CERTIFICATION', 'DATA_SERVICE', 'FINANCING', 'REINSURANCE', 'OTHER'] }, { name: 'agreement_ref', label: '协议受控引用' }, { name: 'valid_from', label: '生效（ISO）' }, { name: 'valid_until', label: '失效（ISO）' }, { name: 'verification_state', label: '核验状态', kind: 'select', options: ['DECLARED', 'VERIFIED', 'UNKNOWN'] }]} initial={{ link_id: id('link'), from_org_id: '', to_org_id: '', relation_type: 'UNDERWRITING', agreement_ref: '', valid_from: iso(-86400_000), valid_until: iso(365 * 86400_000), verification_state: 'DECLARED' }} onSubmit={(values) => submit('/insurance/platform/partner-links', values, '合作关系已登记，公开状态默认为 PRIVATE')} />
      </div>
      <section className="panel"><div className="panel-head"><h3>与既有风险减量开源库的关系</h3><ShieldCheck /></div><div className="alignment-grid"><div><strong>风险事件</strong><p>检测异常可创建既有 RiskEvent，保留设备、操作员、时间和证据。</p></div><div><strong>演示评分</strong><p>继续使用 OUSIF-DEMO-RISK@1.0.0，不改成精算费率。</p></div><div><strong>减量任务</strong><p>同一责任人创建 CHECK_DEVICE 措施并回填完成证据。</p></div><div><strong>模拟保单与报案</strong><p>继续使用 SIM-INSURER-01，真实连接和保险决定保持关闭。</p></div></div></section>
      <section className="panel table-panel"><div className="panel-head"><h3>现有模拟保单与提供方</h3><Badge variant="outline">{data.policies.length} 份模拟保单</Badge></div><p className="panel-copy">提供方：{data.providers.map((item) => `${text(item.insurer_id)}（live_connection=${text(item.live_connection)}）`).join('、') || 'SIM-INSURER-01（模拟）'}</p><div className="table-wrap"><table><thead><tr><th>保单</th><th>产品</th><th>保险方</th><th>核验状态</th><th>终止时间</th></tr></thead><tbody>{data.policies.map((item) => <tr key={text(item.policy_id)}><td>{text(item.policy_id)}</td><td>{text(item.product)}</td><td>{text(item.insurer_id)}</td><td>{text(item.verification_state)}</td><td>{text(item.effective_to)}</td></tr>)}</tbody></table></div></section>
      <section className="panel table-panel"><div className="panel-head"><h3>合作网络目录</h3><Badge variant="outline">{data.links.length} 条</Badge></div><div className="table-wrap"><table><thead><tr><th>关系</th><th>双方</th><th>类型</th><th>核验</th><th>公开状态</th></tr></thead><tbody>{data.links.map((item) => <tr key={text(item.link_id)}><td>{text(item.link_id)}</td><td>{text(item.from_org_id)} → {text(item.to_org_id)}</td><td>{text(item.relation_type)}</td><td>{text(item.verification_state)}</td><td>{text(item.publicity_state)}</td></tr>)}</tbody></table></div></section>
    </>}

    {tab === 'imports' && <>
      <section className="panel import-panel"><div className="panel-head"><div><h3>CSV 预览、验证与正式导入</h3><p>适用于整机、零部件、操作者、运行观察、检测、服务计划和合作网络。单次最多 500 行，文件不超过 1 MB。</p></div><Upload /></div><div className="import-controls"><label>导入类型<select value={importResource} onChange={(event) => { setImportResource(event.target.value); setImportRows([]); setImportPreview(null); setImportResult(null); setValidatedContent(''); setImportFileName('') }}>{rows(catalog.import_resources).map(String).map((item) => <option key={item}>{item}</option>)}</select></label><Button variant="outline" onClick={downloadTemplate}><Download />下载当前类型 CSV 模板</Button><label className="file-picker">选择 CSV 文件<input type="file" accept=".csv,text/csv" onChange={(event) => readCsv(event.target.files?.[0])} /></label></div>{importFileName && <div className="import-file"><FileCheck2 /><span>{importFileName} · {importRows.length} 行</span><Badge variant="outline">仅当前选择内容</Badge></div>}{importRows.length > 0 && <div className="import-preview"><h4>内容预览（前 3 行）</h4><pre>{JSON.stringify(importRows.slice(0, 3), null, 2)}</pre><div className="button-row"><Button className="primary-action" disabled={busy} onClick={validateImport}>预览并验证</Button><Button variant="outline" disabled={busy || text(importPreview?.state) !== 'VALIDATED' || validatedContent !== JSON.stringify(importRows)} onClick={commitImport}>正式写入已验证内容</Button></div></div>}{importResult && <div className="import-result"><strong>{text(importResult.state)}</strong><span>总数 {text(importResult.row_count)} · 成功 {text(importResult.success_count)} · 失败 {text(importResult.error_count)}</span>{rows(importResult.rows).filter((item) => item.status === 'ERROR').map((item) => <p key={text(item.row)}>第 {text(item.row)} 行：{text(item.code)} · {text(item.message)}</p>)}</div>}</section>
      <section className="panel table-panel"><div className="panel-head"><h3>导入批次审计</h3><Badge variant="outline">{data.batches.length} 批</Badge></div><div className="table-wrap"><table><thead><tr><th>批次</th><th>资源</th><th>状态</th><th>预览</th><th>成功／失败</th><th>操作员</th></tr></thead><tbody>{data.batches.map((item) => <tr key={text(item.batch_id)}><td>{text(item.batch_id)}</td><td>{text(item.resource)}</td><td>{text(item.state)}</td><td>{text(item.dry_run)}</td><td>{text(item.success_count)} / {text(item.error_count)}</td><td>{text(item.operator_id)}</td></tr>)}</tbody></table></div></section>
      <section className="panel"><div className="panel-head"><h3>数据导入边界</h3><ShieldCheck /></div><ul className="boundary-list"><li>公开演示只使用合成数据，不上传真实个人证件、金融账户、生产密钥或未授权商业资料。</li><li>预览验证只读，正式写入必须基于同一内容；部分失败会明确标记，不伪报全部成功。</li><li>真实数据接入前须完成租户授权、字段映射、隐私告知、保存期限和合作方审核。</li></ul></section>
    </>}
  </div>
}
