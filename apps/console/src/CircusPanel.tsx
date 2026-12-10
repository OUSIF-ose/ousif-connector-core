import { useEffect, useState } from 'react'
import { CheckCircle2, Link2, Loader2, Play, ScanLine, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { post } from './api'
import type { Task } from './types'

type Connection = { device_id: string; role: 'COMMANDER' | 'PERFORMER'; state: string; live: boolean }
type WorkZone = { zone_id: string; radius_m: number; coordinate_frame: string; source: string; verified_on_device: boolean }
type CircusCue = { cue_id: string; sequence: number; name: string; action: string; speech_text: string; pose_id: string }
type CircusProgram = { id: string; title: string; detail: string; task_ids: string[] }
type CircusResult = {
  name: string
  simulation: boolean
  live_devices_connected: boolean
  evidence_type: string
  connections: Connection[]
  work_zone: WorkZone
  cues: CircusCue[]
  program: CircusProgram[]
  tasks: Task[]
  safety_notice: string
}
type Props = { onFeedback: (message: string) => void; onError: (message: string) => void }

const PREVIEW_CUES = ['跳跃', '后空翻', '向前', '向后', '绕着转圈']
const image = (name: string) => `${import.meta.env.BASE_URL}assets/devices/${name}`

function DevicePortrait({ kind, connected }: { kind: 'x2' | 'd1'; connected?: Connection }) {
  const x2 = kind === 'x2'
  return <figure className={`circus-device ${kind}`}>
    <div className="circus-photo"><img src={image(x2 ? 'lingxi-x2.webp' : 'd1-ultra.webp')} alt={x2 ? '灵犀 X2 具身机器人，双臂举起的官方材料产品图' : 'D1 Ultra 机器狗的官方材料产品图'} /></div>
    <figcaption>
      <div className="circus-device-title"><span><small>{x2 ? 'COMMANDER / 指挥者' : 'PERFORMER / 表演者'}</small><strong>{x2 ? '灵犀 X2 具身机器人' : 'D1 Ultra 机器狗'}</strong></span><Badge variant="outline" className="simulation-badge">{connected ? '已连接 · 模拟' : '待连接 · 模拟'}</Badge></div>
      <p>{x2 ? '模拟场地探查、围栏生成、动作名称语音播放与预设姿势联动。' : '接收虚拟作业围栏，按 cue 执行模拟跳跃、后空翻和移动表演。'}</p>
      <code>{x2 ? 'sim-agibot-x2-01' : 'sim-agibot-d1-ultra-01'}</code>
      <small className="image-credit">图片：智元《{x2 ? '导览导购导引' : '安防巡检'}解决方案》P{x2 ? 12 : 17}</small>
    </figcaption>
  </figure>
}

export default function CircusPanel({ onFeedback, onError }: Props) {
  const [result, setResult] = useState<CircusResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [activeStep, setActiveStep] = useState(-1)

  useEffect(() => {
    if (!result) return
    setActiveStep(0)
    let index = 0
    const timer = window.setInterval(() => {
      index += 1
      if (index >= result.program.length) {
        window.clearInterval(timer)
        return
      }
      setActiveStep(index)
    }, 650)
    return () => window.clearInterval(timer)
  }, [result])

  const run = async () => {
    setBusy(true)
    setResult(null)
    setActiveStep(-1)
    try {
      const response = await post<CircusResult>('/scenarios/S4/run')
      setResult(response)
      onFeedback('马戏表演：X2 与 D1 已建立模拟连接，18 项事务已受理；未连接或控制真实设备。')
    } catch (cause) { onError(cause instanceof Error ? cause.message : '马戏表演场景执行失败') }
    finally { setBusy(false) }
  }

  const x2Connection = result?.connections.find((item) => item.role === 'COMMANDER')
  const d1Connection = result?.connections.find((item) => item.role === 'PERFORMER')
  const completed = !!result && activeStep >= result.program.length - 1

  return <section className="circus-panel" aria-labelledby="circus-title">
    <div className="circus-head"><div><p className="section-kicker">S4 · SIMULATED MULTI-ROBOT CHOREOGRAPHY</p><h2 id="circus-title">马戏表演</h2><p>灵犀 X2 作为指挥者，D1 Ultra 作为表演者。一键连接双机，完成场地探查、虚拟围栏下发和五组语音／姿势／动作联动。</p></div><Badge variant="outline" className="simulation-badge">模拟编排 · 不连接实机</Badge></div>
    <div className="circus-safety"><ShieldAlert size={19} /><p><strong>实机边界：</strong>跳跃和后空翻仅为 OUSIF 模拟动作。官方 SDK 方法、动作前置条件、场地安全包络和实机验收均未完成；页面不产生真实运动。</p></div>
    <div className="circus-devices"><DevicePortrait kind="x2" connected={x2Connection} /><DevicePortrait kind="d1" connected={d1Connection} /></div>
    <div className="circus-command"><div><span className="label">执行链</span><strong>连接双机 → X2 探查 → 围栏下发 → 5 组 cue → 停止</strong><small>每项操作均生成独立模拟事务，ACCEPTED 不代表实机完成。</small></div><Button className="primary-action" onClick={() => void run()} disabled={busy}>{busy ? <Loader2 className="spin" /> : <Play />}连接并执行马戏表演</Button></div>
    <div className="cue-strip" aria-label="马戏表演动作序列">{PREVIEW_CUES.map((name, index) => <span key={name}><small>{String(index + 1).padStart(2, '0')}</small>{name}</span>)}</div>

    {result && <div className="circus-result" aria-live="polite">
      <div className="circus-evidence"><div><Link2 size={18} /><span><strong>双机模拟连接已建立</strong><small>X2 指挥者＋D1 表演者</small></span></div><div><ScanLine size={18} /><span><strong>{result.work_zone.zone_id}</strong><small>虚拟圆形围栏 · 半径 {result.work_zone.radius_m} m · {result.work_zone.coordinate_frame}</small></span></div><div><CheckCircle2 size={18} /><span><strong>{result.tasks.length} 项事务已受理</strong><small>{completed ? '模拟编排展示完成；实机未执行' : '正在按节目单展示模拟编排'}</small></span></div></div>
      <div className="program-layout">
        <ol className="program-timeline">{result.program.map((step, index) => <li key={step.id} className={index === activeStep ? 'active' : index < activeStep ? 'sequenced' : ''}><span>{index + 1}</span><div><strong>{step.title}</strong><p>{step.detail}</p><small>{step.task_ids.length ? `${step.task_ids.length} 项模拟事务` : '适配器连接审计'}</small></div></li>)}</ol>
        <div className="cue-ledger"><div className="panel-head"><h3>语音与姿势联动清单</h3><Badge variant="outline">{result.cues.length} 组 cue</Badge></div>{result.cues.map((cue) => <article key={cue.cue_id}><span>{cue.sequence}</span><div><strong>{cue.name}</strong><code>{cue.action}</code><p>语音：“{cue.speech_text}”</p><small>姿势：{cue.pose_id} · {cue.cue_id}</small></div></article>)}<p className="form-note">{result.safety_notice}</p></div>
      </div>
    </div>}
  </section>
}
