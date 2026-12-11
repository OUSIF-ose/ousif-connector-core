import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bot, Hand, Loader2, MapPin,
  MessageSquare, Pause, Play, Power, Radio, ShieldAlert, Square,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { api, post } from './api'
import CircusPanel from './CircusPanel'
import type { Task } from './types'

const D1_DEVICE = 'sim-agibot-d1-ultra-01'
const X2_DEVICE = 'sim-agibot-x2-01'
const ZERO = { linear_x_m_s: 0, angular_z_rad_s: 0 }
const makeId = () => globalThis.crypto?.randomUUID?.() || `demo-${Date.now()}-${Math.random().toString(16).slice(2)}`

type TeleopSession = {
  session_id: string
  device_id: string
  state: string
  motion_enabled: boolean
  heartbeat_hz: number
  command_ttl_ms: number
  session_timeout_ms: number
  simulation: boolean
}
type HeartbeatResult = { sequence: number; expires_at: string; session_expires_at: string }
type ActionResult = { session: TeleopSession; hardware_estop: boolean }
type Props = { onFeedback: (message: string) => void; onError: (message: string) => void }

function D1Panel({ onFeedback, onError }: Props) {
  const [session, setSession] = useState<TeleopSession | null>(null)
  const [busy, setBusy] = useState('')
  const [speed, setSpeed] = useState(0.2)
  const [direction, setDirection] = useState('静止')
  const [heartbeat, setHeartbeat] = useState<HeartbeatResult | null>(null)
  const [degraded, setDegraded] = useState('')
  const sessionRef = useRef<TeleopSession | null>(null)
  const commandRef = useRef({ ...ZERO })
  const sequenceRef = useRef(0)
  const haltedRef = useRef(false)
  const failsafeInFlight = useRef(false)
  const heartbeatRuntimeRef = useRef<{ stop: () => Promise<void> } | null>(null)
  sessionRef.current = session

  const zero = useCallback(() => {
    commandRef.current = { ...ZERO }
    setDirection('静止')
  }, [])

  const failSafe = useCallback(async (reason: string) => {
    zero()
    haltedRef.current = true
    setDegraded(reason)
    const active = sessionRef.current
    if (!active || failsafeInFlight.current) return
    failsafeInFlight.current = true
    try {
      const result = await post<ActionResult>(`/teleop/sessions/${active.session_id}/stop`, { reason })
      setSession({ ...result.session, motion_enabled: false })
    } catch {
      setSession((current) => current ? { ...current, state: 'STOPPED', motion_enabled: false } : null)
    } finally {
      failsafeInFlight.current = false
    }
  }, [zero])

  useEffect(() => {
    const sessionId = session?.session_id
    if (!sessionId) return
    let disposed = false
    let inFlight = false
    const idleWaiters = new Set<() => void>()
    const tick = async () => {
      if (disposed || inFlight || haltedRef.current || document.hidden) return
      inFlight = true
      const sequence = ++sequenceRef.current
      try {
        const result = await post<HeartbeatResult>(`/teleop/sessions/${sessionId}/heartbeat`, {
          sequence, client_sent_at: new Date().toISOString(), command: commandRef.current,
        })
        if (!disposed) setHeartbeat(result)
      } catch (cause) {
        if (!disposed) {
          onError(`D1 心跳异常，已触发软件停止：${cause instanceof Error ? cause.message : '未知错误'}`)
          await failSafe('heartbeat-error')
        }
      } finally {
        inFlight = false
        if (disposed && idleWaiters.size) {
          idleWaiters.forEach((resolve) => resolve())
          idleWaiters.clear()
        }
      }
    }
    const timer = window.setInterval(() => void tick(), 50)
    const stop = async () => {
      disposed = true
      window.clearInterval(timer)
      if (inFlight) await new Promise<void>((resolve) => idleWaiters.add(resolve))
    }
    const runtime = { stop }
    heartbeatRuntimeRef.current = runtime
    void tick()
    const release = () => zero()
    const blur = () => {
      zero()
      onError('D1 窗口失焦：运动指令已清零并请求软件停止。')
      void failSafe('window-blur')
    }
    const visibility = () => { if (document.hidden) blur() }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('blur', blur)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('blur', blur)
      document.removeEventListener('visibilitychange', visibility)
      zero()
      if (heartbeatRuntimeRef.current === runtime) heartbeatRuntimeRef.current = null
      void (async () => {
        await stop()
        if (sessionRef.current?.session_id === sessionId) {
          await api(`/teleop/sessions/${sessionId}`, { method: 'DELETE', body: '{}' }).catch(() => {})
        }
      })()
    }
  }, [session?.session_id, failSafe, onError, zero])

  const createSession = async () => {
    setBusy('create')
    setDegraded('')
    haltedRef.current = false
    sequenceRef.current = 0
    setHeartbeat(null)
    try {
      const result = await post<TeleopSession>('/teleop/sessions', { device_id: D1_DEVICE, owner: `web-d1-${makeId()}` })
      setSession(result)
      onFeedback('D1 模拟远遥会话已建立；零速度心跳已启动，站立确认后才允许运动。')
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'D1 会话建立失败') }
    finally { setBusy('') }
  }

  const action = async (name: 'robot.stand' | 'robot.lie') => {
    if (!session) return
    zero()
    setBusy(name)
    try {
      const result = await post<ActionResult>(`/teleop/sessions/${session.session_id}/action`, { action: name })
      setSession(result.session)
      onFeedback(`${name} 已生成模拟 HighLevel 语义预览；未调用真实 SDK。`)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'D1 动作失败')
      await failSafe('action-error')
    } finally { setBusy('') }
  }

  const stop = async () => {
    if (!session) return
    zero()
    setBusy('stop')
    try {
      const result = await post<ActionResult & { stopped: boolean }>(`/teleop/sessions/${session.session_id}/stop`, { reason: 'operator-stop' })
      setSession(result.session)
      onFeedback('D1 已生成模拟软件停止与零速度指令；这不是硬件急停。')
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'D1 停止请求失败')
      setDegraded('stop-request-failed')
      haltedRef.current = true
    } finally { setBusy('') }
  }

  const end = async () => {
    if (!session) return
    zero()
    setBusy('end')
    try {
      await heartbeatRuntimeRef.current?.stop()
      await api(`/teleop/sessions/${session.session_id}`, { method: 'DELETE', body: '{}' })
      onFeedback('D1 模拟会话已结束，零速度已提交，控制租约已释放。')
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'D1 会话释放失败') }
    finally {
      setSession(null)
      setHeartbeat(null)
      setDegraded('')
      haltedRef.current = false
      sequenceRef.current = 0
      setBusy('')
    }
  }

  const move = (next: 'forward' | 'backward' | 'left' | 'right') => {
    if (!session?.motion_enabled || degraded || busy) return
    const commands = {
      forward: { linear_x_m_s: speed, angular_z_rad_s: 0 },
      backward: { linear_x_m_s: -speed, angular_z_rad_s: 0 },
      left: { linear_x_m_s: 0, angular_z_rad_s: 0.25 },
      right: { linear_x_m_s: 0, angular_z_rad_s: -0.25 },
    }
    commandRef.current = commands[next]
    setDirection({ forward: '前进', backward: '后退', left: '左转', right: '右转' }[next])
  }
  const directionProps = (next: 'forward' | 'backward' | 'left' | 'right') => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => { if (event.button === 0) { event.preventDefault(); move(next) } },
    onPointerUp: zero,
    onPointerCancel: zero,
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => { if ([' ', 'Enter'].includes(event.key)) { event.preventDefault(); if (!event.repeat) move(next) } },
    onKeyUp: (event: React.KeyboardEvent<HTMLButtonElement>) => { if ([' ', 'Enter'].includes(event.key)) zero() },
    onBlur: zero,
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  })
  const canMove = !!session?.motion_enabled && !degraded && !busy

  return <section className="panel teleop-device" aria-labelledby="d1-title">
    <div className="teleop-heading"><div className="teleop-title"><span className="device-symbol"><Bot size={23} /></span><div><p className="section-kicker">D1 ULTRA · HIGHLEVEL EDGE TELEOP</p><h2 id="d1-title">机器狗远遥示范</h2></div></div><Badge variant="outline" className="simulation-badge">模拟，不连接实机</Badge></div>
    <p className="teleop-intro">边缘代理边界＋短时控制会话。20 Hz 零速度心跳持续保活；只有站立确认后，按下方向键才生成限速运动指令。</p>
    <div className="safety-banner"><ShieldAlert size={18} /><p>无官方 ROS／导航／航点／自动回充接口。SDK 控制权、3 秒流中断阻尼趴下和电池保护缺口必须在实机门禁中单独验证。</p></div>
    <div className="session-strip"><span><Radio size={15} />{session ? `会话 ${session.state}` : '尚未建立会话'}</span><span>{session ? `SEQ ${heartbeat?.sequence ?? 0}` : '20 Hz / TTL 250 ms'}</span><strong>{direction}</strong></div>
    {degraded && <div className="teleop-degraded" role="alert">已触发故障安全：{degraded}。请结束当前会话并重新建立。</div>}
    <div className="session-actions">
      {!session ? <Button className="primary-action" onClick={() => void createSession()} disabled={!!busy}>{busy === 'create' ? <Loader2 className="spin" /> : <Power />}建立远遥会话</Button> : <>
        <Button variant="outline" onClick={() => void action('robot.stand')} disabled={!!busy || !!degraded}>{busy === 'robot.stand' ? <Loader2 className="spin" /> : <Play />}确认站立</Button>
        <Button variant="outline" onClick={() => void action('robot.lie')} disabled={!!busy || !!degraded}>{busy === 'robot.lie' ? <Loader2 className="spin" /> : <Square />}趴下</Button>
        <Button variant="outline" onClick={() => void end()} disabled={!!busy}>{busy === 'end' ? <Loader2 className="spin" /> : <Power />}结束会话</Button>
      </>}
    </div>
    <div className="teleop-control-grid">
      <div className="direction-pad" aria-label="D1 方向控制，按下运动松开停止">
        <span />
        <button aria-label="D1 前进" disabled={!canMove} {...directionProps('forward')}><ArrowUp /><span>前进</span></button>
        <span />
        <button aria-label="D1 左转" disabled={!canMove} {...directionProps('left')}><ArrowLeft /><span>左转</span></button>
        <div className="direction-center"><strong>{direction}</strong><small>松开即零速度</small></div>
        <button aria-label="D1 右转" disabled={!canMove} {...directionProps('right')}><ArrowRight /><span>右转</span></button>
        <span />
        <button aria-label="D1 后退" disabled={!canMove} {...directionProps('backward')}><ArrowDown /><span>后退</span></button>
        <span />
      </div>
      <div className="motion-policy"><label>远遥速度（m/s）<input type="number" min="0.05" max="0.5" step="0.05" value={speed} onChange={(event) => setSpeed(Math.min(0.5, Math.max(0.05, Number(event.target.value))))} disabled={!session || !!degraded} /></label><dl><div><dt>心跳</dt><dd>20 Hz</dd></div><div><dt>指令有效期</dt><dd>250 ms</dd></div><div><dt>会话超时</dt><dd>1200 ms</dd></div><div><dt>横移</dt><dd>不支持</dd></div></dl><Button className="software-stop" onClick={() => void stop()} disabled={!session || !!busy}>{busy === 'stop' ? <Loader2 className="spin" /> : <Square />}软件停止并清零</Button><p>软件停止不等于硬件急停；实机必须由现场人员按官方流程接管。</p></div>
    </div>
  </section>
}

const X2_POINTS = [{ id: 'welcome', label: '迎宾点' }, { id: 'exhibition', label: 'OUSIF 展区' }, { id: 'ai-lab', label: '物理 AI 实验区' }]
function X2Panel({ onFeedback, onError }: Props) {
  const [point, setPoint] = useState('welcome')
  const [content, setContent] = useState('welcome-zh-CN')
  const [state, setState] = useState('IDLE')
  const [busy, setBusy] = useState('')
  const [lastTransaction, setLastTransaction] = useState('')
  const owner = useRef(`web-x2-${makeId()}`)

  const run = async (action: string, reason?: string) => {
    setBusy(action)
    try {
      let lease: { lease_id: string; generation: number } | null = null
      if (!['status.query', 'safety.stop'].includes(action)) {
        lease = await post<{ lease_id: string; generation: number }>('/leases', { device_id: X2_DEVICE, owner: owner.current, ttl_seconds: 30, scopes: [action] })
      }
      const payloads: Record<string, Record<string, unknown>> = {
        'status.query': {},
        'guide.start': { route: 'demo-exhibition-route', point_id: point },
        'guide.pause': { reason: 'visitor-interaction' },
        'guide.resume': { point_id: point },
        'guide.stop': { reason: reason || 'demonstration-complete' },
        'speech.play': { content_id: content, point_id: point },
      }
      const task = await post<Task>('/tasks', { device_id: X2_DEVICE, action, payload: payloads[action], issuer: owner.current, transaction_id: makeId(), lease_id: lease?.lease_id, lease_generation: lease?.generation })
      setLastTransaction(task.transaction_id)
      if (action === 'guide.start' || action === 'guide.resume') setState('RUNNING')
      if (action === 'guide.pause') setState('PAUSED')
      if (action === 'guide.stop') setState(reason === 'onsite-controller-takeover' ? 'TAKEOVER' : 'STOPPED')
      onFeedback(`${action} 已生成 X2 模拟低频 RPC 任务；未调用真实机器人。`)
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'X2 远程导览操作失败') }
    finally { setBusy('') }
  }
  const takeover = async () => { await run('guide.stop', 'onsite-controller-takeover') }
  const actionButton = (action: string, label: string, icon: React.ReactNode, disabled = false) => <Button variant="outline" onClick={() => void run(action)} disabled={!!busy || disabled}>{busy === action ? <Loader2 className="spin" /> : icon}{label}</Button>

  return <section className="panel teleop-device" aria-labelledby="x2-title">
    <div className="teleop-heading"><div className="teleop-title"><span className="device-symbol"><Bot size={23} /></span><div><p className="section-kicker">LINGXI X2 · LOW-FREQUENCY RPC GUIDE</p><h2 id="x2-title">具身机器人远程导览</h2></div></div><Badge variant="outline" className="simulation-badge">模拟，不连接实机</Badge></div>
    <p className="teleop-intro">HTTP JSON RPC 只承担低频状态、导览启停与讲解调度；ROS 2 Topic 只按需接入状态和异常事件。本页不提供高频摇杆。</p>
    <div className="safety-banner"><Hand size={18} /><p>现场接管顺序：APP 暂停 → 遥控器接管 → 必要时由受训人员执行官方急停。真实急停会导致全身卸力瘫倒，必须使用保护架。</p></div>
    <div className="guide-status"><span>导览状态</span><strong>{state}</strong><code>{lastTransaction || '等待第一项模拟事务'}</code></div>
    <div className="guide-form"><label>目标点位<select value={point} onChange={(event) => setPoint(event.target.value)}>{X2_POINTS.map((item) => <option key={item.id} value={item.id}>{item.label} / {item.id}</option>)}</select></label><label>已审核讲解内容<select value={content} onChange={(event) => setContent(event.target.value)}><option value="welcome-zh-CN">迎宾讲解 / welcome-zh-CN</option><option value="ousif-intro">OUSIF 社区介绍 / ousif-intro</option><option value="safety-notice">参观安全提示 / safety-notice</option></select></label></div>
    <div className="guide-actions">
      {actionButton('status.query', '查询状态', <Radio />)}
      {actionButton('guide.start', '开始导览', <Play />)}
      {actionButton('guide.pause', '暂停', <Pause />, state !== 'RUNNING')}
      {actionButton('guide.resume', '继续', <Play />, state !== 'PAUSED')}
      {actionButton('speech.play', '触发讲解', <MessageSquare />)}
      {actionButton('guide.stop', '停止导览', <Square />, state === 'IDLE' || state === 'STOPPED')}
    </div>
    <div className="takeover-panel"><div><MapPin size={19} /><span><strong>现场接管演练</strong><small>登记接管意图并生成 guide.stop 模拟任务；不会切换真实控制器。</small></span></div><Button variant="outline" onClick={() => void takeover()} disabled={!!busy || state === 'IDLE'}><Hand />登记现场接管</Button></div>
    <div className="interface-boundary"><span>允许：状态查询、预配置路线、暂停／继续、讲解内容 ID</span><span>禁止：/cmd_vel、关节、力矩、高频运动、无人值守</span></div>
  </section>
}

export default function TeleopLab(props: Props) {
  return <div className="view-stack teleop-lab"><section className="section-intro"><p className="section-kicker">SIMULATED REMOTE OPERATION · LOCAL SAFETY FIRST</p><h2>两类本体，两条明确的接口路线</h2><p>D1 Ultra 使用 HighLevel 边缘代理与短时心跳；灵犀 X2 使用低频 RPC 导览控制台。所有按钮只操作 OUSIF 模拟服务，厂商方法和实机证据均需后续评审。</p></section><CircusPanel {...props} /><D1Panel {...props} /><X2Panel {...props} /></div>
}
