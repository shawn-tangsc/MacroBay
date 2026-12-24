import { useEffect, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroReleaseRow } from '@capabilities/event-watch/browser'

import type { EventWorkRecord, MonkeyHandoffQueuesView } from '../../contracts/monkeyHandoff'
import { eventTradeClient } from '../read/eventTradeClient'
import { useMacroReleaseWindow } from './useMacroReleaseWindow'
import monkeyHeadUrl from './assets/monkey-head.png'
import oxHeadUrl from './assets/ox-head.png'

function eventTimeMs(row: MacroReleaseRow): number {
  if (row.scheduledAt !== undefined) {
    const ms = Date.parse(row.scheduledAt)
    if (Number.isFinite(ms)) return ms
  }
  if (row.scheduledDate !== undefined) {
    const ms = Date.parse(`${row.scheduledDate}T00:00:00.000Z`)
    if (Number.isFinite(ms)) return ms
  }
  return 0
}

function whenText(row: MacroReleaseRow, time: (instant: string) => string): string {
  if (row.scheduledAt !== undefined) return time(row.scheduledAt)
  if (row.scheduledDate !== undefined) return `${row.scheduledDate} 日期`
  return '时刻未定'
}

function stateLabel(row: MacroReleaseRow, nowMs: number): string {
  if (row.releaseStatus === 'published' || row.publishedAt.state === 'present') return '已发布'
  return eventTimeMs(row) < nowMs ? '已到时间' : '预案未写'
}

const SOURCE_LABEL: Readonly<Record<string, string>> = {
  news: '未确认新闻',
  'hot-topic': '热点',
  'x-post': '博主帖'
}

const TYPE_LABEL: Readonly<Record<string, string>> = {
  personnel: '人事',
  'corporate-action': '公司动作',
  policy: '政策',
  geopolitical: '地缘',
  other: '其他'
}

const MAGNITUDE_LABEL: Readonly<Record<string, string>> = { high: '高', medium: '中', low: '低' }

const BLOCKED_LABEL: Readonly<Record<string, string>> = {
  unconfirmed: '未确认',
  'low-impact': '影响不足',
  'invalid-type': '非突发 5 类',
  'no-eligible-instrument': '池内无受影响标的'
}

function eventStatusLabel(work: EventWorkRecord): string {
  if (work.status === 'background') {
    const reason = work.blockedReason === undefined ? undefined : BLOCKED_LABEL[work.blockedReason]
    return reason === undefined ? '背景事件' : `背景事件 · ${reason}`
  }
  return work.status === 'triggered' ? '结论待出' : '确认事件'
}

function affectedText(work: EventWorkRecord): string | undefined {
  if (work.eligibleInstruments.length > 0) return work.eligibleInstruments.join(' / ')
  if (work.outOfPool.length > 0) return `池外：${work.outOfPool.join(' / ')}`
  return undefined
}

/** 设计稿里突发行的第二行：确认时刻 + 受影响标的（池外时写池外）。 */
function eventSubline(work: EventWorkRecord, time: (instant: string) => string): string | undefined {
  const parts: string[] = []
  if (work.confirmedAt !== null) parts.push(`确认 ${time(work.confirmedAt)}`)
  if (work.eligibleInstruments.length > 0) parts.push(`受影响：${work.eligibleInstruments.join(' / ')}`)
  else if (work.outOfPool.length > 0) parts.push(`池外：${work.outOfPool.join(' / ')}`)
  return parts.length === 0 ? undefined : parts.join(' · ')
}

function statusTone(label: string): string {
  if (label === '已出结论' || label === '预案已写' || label === '已发布') return ' ok'
  if (label === '结论待出' || label === '预案未写') return ' wait'
  return ''
}

/** 申猴交接两类队列：每 60 秒经 IPC 读已落库事件工作（读不到是错误态，不是空态）。 */
function useMonkeyQueues(): Readonly<{ view: MonkeyHandoffQueuesView | undefined; reload: () => void }> {
  const [view, setView] = useState<MonkeyHandoffQueuesView | undefined>(undefined)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const next = await eventTradeClient.queryEventTradeQueues({ asOf: new Date().toISOString() })
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [tick])
  return { view, reload: () => setTick(value => value + 1) }
}

/**
 * 事件队列（两栏设计稿，2026-12-25 按设计稿还原）：
 * 左栏「日程事件」= 丑牛未来 7 天一级 + FOMC；右栏「突发」= 申猴确认突发 + 线索。
 * 两栏各带头像与来源，各先显示 3 条，超过时给「展开…全部 N 条」；空态行不渲染，读不到给错误 + 重试。
 */
export function DragonWorkbenchQueueLive(): ReactElement {
  const timeZone = useShellTimeZone()
  const formatTime = useShellTimeFormat()
  // 队列行用紧凑时刻（同日 HH:mm、跨日 MM-DD HH:mm），与设计稿行内格式一致；详细时刻仍走统一格式化。
  const queueTime = (instant: string): string => formatShellClock(instant, { timeZone }) ?? formatTime(instant)
  // 日程队列只看未来 7 天；过去已发布的场次不进队列（用户 2026-12-24：怎么是过去的事件？）。
  const { view, reload } = useMacroReleaseWindow(7)
  const monkey = useMonkeyQueues()
  const nowMs = Date.now()
  const rows = view.state === 'available'
    ? view.releases
      .filter((row) => row.eligibility.eligible)
      .filter((row) => eventTimeMs(row) >= nowMs - 60_000)
      .sort((left, right) => eventTimeMs(left) - eventTimeMs(right))
    : []
  const monkeyEvents = monkey.view?.state === 'available' ? monkey.view.eventQueue : []
  const monkeyLeads = monkey.view?.state === 'available' ? monkey.view.leadQueue : []
  const [scheduledExpanded, setScheduledExpanded] = useState(false)
  const [breakingExpanded, setBreakingExpanded] = useState(false)
  const breaking = [
    ...monkeyEvents.map((work) => ({ key: `event:${work.eventKey}`, kind: 'event' as const, work, at: Date.parse(work.confirmedAt ?? work.firstSeenAt) })),
    ...monkeyLeads.map((work) => ({ key: `lead:${work.eventKey}`, kind: 'lead' as const, work, at: Date.parse(work.firstSeenAt) }))
  ].sort((left, right) => (Number.isFinite(right.at) ? right.at : 0) - (Number.isFinite(left.at) ? left.at : 0))
  const shownScheduled = scheduledExpanded ? rows : rows.slice(0, 3)
  const shownBreaking = breakingExpanded ? breaking : breaking.slice(0, 3)

  return (
    <>
      <div className="panel-h"><h2>事件队列</h2><span className="h-right">未来 7 天 · 最近 24 小时</span></div>
      <div className="q-body">
        <div className="q-col">
          <div className="q-h q-col-h">
            <span className="av sm"><img data-agent-avatar="ox" src={oxHeadUrl} alt="" /></span>
            <b>日程事件</b>
            <span>丑牛 · 美国一级</span>
          </div>
          <div className="q-list">
            {view.state === 'loading' ? <LoadingState label="读取中" minHeight={40} /> : null}
            {view.state === 'unavailable' ? (
              <p className="q-sub">日程事件拿不到（{view.failureCode}）<button className="go" type="button" onClick={reload}>再试一次</button></p>
            ) : null}
            {shownScheduled.map((row) => {
              const label = stateLabel(row, nowMs)
              return (
                <div className="q-row" key={row.releaseKey}>
                  <time>{whenText(row, queueTime)}</time>
                  <b>{row.title}</b>
                  <span className="tag gold">一级</span>
                  <span className={`chip${statusTone(label)}`}>{label}</span>
                </div>
              )
            })}
            {rows.length > 3 ? (
              <button className="q-more-btn" type="button" onClick={() => setScheduledExpanded((value) => !value)}>
                {scheduledExpanded ? '收起' : `展开未来 7 天全部 ${rows.length} 条`}
              </button>
            ) : null}
          </div>
        </div>
        <div className="q-col">
          <div className="q-h q-col-h">
            <span className="av sm"><img data-agent-avatar="monkey" src={monkeyHeadUrl} alt="" /></span>
            <b>突发</b>
            <span>申猴确认后手递</span>
          </div>
          <div className="q-list">
            {monkey.view === undefined ? <LoadingState label="读取中" minHeight={40} /> : null}
            {monkey.view?.state === 'unavailable' ? (
              <p className="q-sub">确认与线索拿不到（{monkey.view.reason}）<button className="go" type="button" onClick={monkey.reload}>再试一次</button></p>
            ) : null}
            {shownBreaking.map((item) => {
              const work = item.work
              if (item.kind === 'lead') {
                const subline = [work.reason, affectedText(work)].filter((part): part is string => part !== undefined && part !== '').join(' · ')
                return (
                  <div className="q-item" key={item.key}>
                    <div className="q-row brk">
                      <time>{queueTime(work.firstSeenAt)}</time>
                      <b>{work.title}</b>
                      <span className="tag">{SOURCE_LABEL[work.sourceKind ?? ''] ?? '线索'}</span>
                      <span className="chip">线索 · 观察中</span>
                    </div>
                    {subline === '' ? null : <div className="q-sub">{subline}</div>}
                  </div>
                )
              }
              const subline = eventSubline(work, queueTime)
              const label = eventStatusLabel(work)
              return (
                <div className="q-item" key={item.key}>
                  <div className="q-row brk">
                    <time>{queueTime(work.confirmedAt ?? work.firstSeenAt)}</time>
                    <b>{work.title}</b>
                    {work.type === undefined ? null : <span className="tag">{TYPE_LABEL[work.type] ?? work.type}</span>}
                    {work.magnitude === undefined ? null : <em>量级 {MAGNITUDE_LABEL[work.magnitude] ?? work.magnitude}</em>}
                    <span className={`chip${statusTone(label)}`}>{label}</span>
                  </div>
                  {subline === undefined ? null : <div className="q-sub">{subline}</div>}
                </div>
              )
            })}
            {breaking.length > 3 ? (
              <button className="q-more-btn" type="button" onClick={() => setBreakingExpanded((value) => !value)}>
                {breakingExpanded ? '收起' : `展开最近 24 小时全部 ${breaking.length} 条`}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </>
  )
}
