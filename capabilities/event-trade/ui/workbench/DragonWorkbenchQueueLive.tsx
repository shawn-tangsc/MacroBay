import { useEffect, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroReleaseRow } from '@capabilities/event-watch/browser'

import type { EventWorkRecord, MonkeyHandoffQueuesView } from '../../contracts/monkeyHandoff'
import { eventTradeClient } from '../read/eventTradeClient'
import { useMacroReleaseWindow } from './useMacroReleaseWindow'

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

/** 设计稿里突发行的第二行：量级 + 受影响标的（池外时写池外）。 */
function eventSubline(work: EventWorkRecord): string | undefined {
  const parts: string[] = []
  if (work.magnitude !== undefined) parts.push(`量级 ${MAGNITUDE_LABEL[work.magnitude] ?? work.magnitude}`)
  if (work.eligibleInstruments.length > 0) parts.push(`受影响：${work.eligibleInstruments.join(' / ')}`)
  else if (work.outOfPool.length > 0) parts.push(`池外：${work.outOfPool.join(' / ')}`)
  return parts.length === 0 ? undefined : parts.join(' · ')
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
 * 事件队列（单列合并，用户 2026-12-24 定：不分子区标题、不摆日程事件/确认突发/线索三块表头）：
 * 同一张列表里列丑牛未来 7 天一级 + FOMC、申猴确认突发、申猴线索；线索行带「线索 · 观察中」芯片。
 * 日程只看未来 7 天、过去不进；空态行不渲染；读不到显示错误 + 重试。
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

  const anyLoading = view.state === 'loading' || monkey.view === undefined
  const hasRows = rows.length > 0 || monkeyEvents.length > 0 || monkeyLeads.length > 0
  return (
    <>
      <div className="panel-h"><h2>事件队列</h2><span className="h-right">未来 7 天</span></div>
      <div className="q-body">
        <div className="q-list">
          {!hasRows && anyLoading ? <LoadingState label="读取中" minHeight={40} /> : null}
          {view.state === 'unavailable' ? (
            <p className="q-sub">日程事件拿不到（{view.failureCode}）<button className="go" type="button" onClick={reload}>再试一次</button></p>
          ) : null}
          {monkey.view?.state === 'unavailable' ? (
            <p className="q-sub">确认与线索拿不到（{monkey.view.reason}）<button className="go" type="button" onClick={monkey.reload}>再试一次</button></p>
          ) : null}
          {rows.map((row) => (
            <div className="q-row" key={row.releaseKey}>
              <time>{whenText(row, queueTime)}</time>
              <span className="q-main">
                <span className="q-title"><b>{row.title}</b><span className="tag gold">一级</span></span>
              </span>
              <span className={`q-status${stateLabel(row, nowMs) === '预案未写' ? ' warn' : ''}`}>{stateLabel(row, nowMs)}</span>
            </div>
          ))}
          {monkeyEvents.map((work) => {
            const subline = eventSubline(work)
            return (
              <div className="q-row" key={work.eventKey}>
                <time>{queueTime(work.confirmedAt ?? work.firstSeenAt)}</time>
                <span className="q-main">
                  <span className="q-title">
                    <b>{work.title}</b>
                    {work.type === undefined ? null : <span className="tag">{TYPE_LABEL[work.type] ?? work.type}</span>}
                  </span>
                  {subline === undefined ? null : <span className="q-subline">{subline}</span>}
                </span>
                <span className="q-status">{eventStatusLabel(work)}</span>
              </div>
            )
          })}
          {monkeyLeads.map((work) => {
            const subline = [work.reason, affectedText(work)].filter((part): part is string => part !== undefined && part !== '').join(' · ')
            return (
              <div className="q-row" key={work.eventKey}>
                <time>{queueTime(work.firstSeenAt)}</time>
                <span className="q-main">
                  <span className="q-title">
                    <b>{work.title}</b>
                    <span className="tag">{SOURCE_LABEL[work.sourceKind ?? ''] ?? '线索'}</span>
                  </span>
                  {subline === '' ? null : <span className="q-subline">{subline}</span>}
                </span>
                <span className="q-status">线索 · 观察中</span>
              </div>
            )
          })}
        </div>
      </div>
    </>

  )
}
