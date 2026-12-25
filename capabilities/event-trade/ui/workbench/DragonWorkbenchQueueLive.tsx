import { useEffect, useRef, useState, type ReactElement, type UIEvent } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroReleaseRow } from '@capabilities/event-watch/browser'

import type { EventWorkRecord, MonkeyHandoffQueuesView } from '../../contracts/monkeyHandoff'
import { eventTradeClient } from '../read/eventTradeClient'
import { useMacroReleaseWindow } from './useMacroReleaseWindow'
import { DragonWorkbenchEmpty } from './DragonWorkbenchEmpty'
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
 * 两栏是两张内部卡片，各带头像与标题；每批 3 条，滚动到底部继续加载下一批（同移动端信息流）。
 * 空态行不渲染，读不到给错误 + 重试。
 */
export function DragonWorkbenchQueueLive(): ReactElement {
  const timeZone = useShellTimeZone()
  const formatTime = useShellTimeFormat()
  // 队列行用紧凑时刻（同日 HH:mm、跨日 MM-DD HH:mm），与设计稿行内格式一致；详细时刻仍走统一格式化。
  const queueTime = (instant: string): string => formatShellClock(instant, { timeZone }) ?? formatTime(instant)
  // 日程队列：普通日程只看未来 7 天；利率决议（FOMC）只要排了具体时刻就落进队列，不受 7 天窗口限制
  // （用户 2026-12-25：利率只要有时间了，就可以落）。只有日期、待排时刻的 FOMC 不进队列。
  // 过去已发布的场次不进队列（用户 2026-12-24：怎么是过去的事件？）。
  const { view, reload } = useMacroReleaseWindow(7)
  const { view: wideView } = useMacroReleaseWindow(400)
  const monkey = useMonkeyQueues()
  const nowMs = Date.now()
  const withinWindow = view.state === 'available'
    ? view.releases
      .filter((row) => row.eligibility.eligible)
      .filter((row) => eventTimeMs(row) >= nowMs - 60_000)
    : []
  const datedRateEvents = wideView.state === 'available'
    ? wideView.releases
      .filter((row) => row.isFomc && row.scheduledAt !== undefined)
      .filter((row) => eventTimeMs(row) >= nowMs - 60_000)
    : []
  const rowsByKey = new Map<string, MacroReleaseRow>()
  for (const row of [...withinWindow, ...datedRateEvents]) rowsByKey.set(row.releaseKey, row)
  const rows = [...rowsByKey.values()]
    // 利率决议只在有具体时刻时进日程队列；待排时刻的日期型不落。
    .filter((row) => !row.isFomc || row.scheduledAt !== undefined)
    .sort((left, right) => eventTimeMs(left) - eventTimeMs(right))
  const monkeyEvents = monkey.view?.state === 'available' ? monkey.view.eventQueue : []
  const monkeyLeads = monkey.view?.state === 'available' ? monkey.view.leadQueue : []
  const [scheduledShown, setScheduledShown] = useState(3)
  const [breakingShown, setBreakingShown] = useState(3)
  const scheduledListRef = useRef<HTMLDivElement | null>(null)
  const breakingListRef = useRef<HTMLDivElement | null>(null)
  const breaking = [
    ...monkeyEvents.map((work) => ({ key: `event:${work.eventKey}`, kind: 'event' as const, work, at: Date.parse(work.confirmedAt ?? work.firstSeenAt) })),
    ...monkeyLeads.map((work) => ({ key: `lead:${work.eventKey}`, kind: 'lead' as const, work, at: Date.parse(work.firstSeenAt) }))
  ].sort((left, right) => (Number.isFinite(right.at) ? right.at : 0) - (Number.isFinite(left.at) ? left.at : 0))
  const shownScheduled = rows.slice(0, scheduledShown)
  const shownBreaking = breaking.slice(0, breakingShown)
  const onScrollMore = (event: UIEvent<HTMLDivElement>, total: number, setShown: (update: (value: number) => number) => void): void => {
    const list = event.currentTarget
    if (list.scrollTop + list.clientHeight < list.scrollHeight - 24) return
    setShown((value) => Math.min(Math.max(total, 3), value + 3))
  }
  // 列表还没滚动条却仍有未显示的条目时（卡片还有空位），自动再放一批；
  // 这样不会出现“第三条以下还有内容，但没得滚、也触发不了加载”。
  useEffect(() => {
    const fill = (list: HTMLDivElement | null, shown: number, total: number, setShown: (update: (value: number) => number) => void): void => {
      if (list === null || shown >= total || list.clientHeight === 0) return
      if (list.scrollHeight <= list.clientHeight + 4) setShown((value) => Math.min(total, value + 3))
    }
    fill(scheduledListRef.current, scheduledShown, rows.length, setScheduledShown)
    fill(breakingListRef.current, breakingShown, breaking.length, setBreakingShown)
  }, [scheduledShown, breakingShown, rows.length, breaking.length])

  return (
    <>
      <div className="panel-h"><h2>事件队列</h2><span className="h-right">未来 7 天 · 最近 24 小时</span></div>
      <div className="q-body">
        <div className="q-col">
          <div className="q-h q-col-h">
            <span className="av sm"><img data-agent-avatar="ox" src={oxHeadUrl} alt="" /></span>
            <b>日程事件</b>
          </div>
          <div className="q-list" ref={scheduledListRef} onScroll={(event) => onScrollMore(event, rows.length, setScheduledShown)}>
            {view.state === 'loading' ? <LoadingState label="读取中" minHeight={40} /> : null}
            {view.state === 'unavailable' ? (
              <p className="q-sub">日程事件拿不到（{view.failureCode}）<button className="go" type="button" onClick={reload}>再试一次</button></p>
            ) : null}
            {view.state === 'available' && rows.length === 0 ? <DragonWorkbenchEmpty message="未来 7 天没有已录入的一级事件" /> : null}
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
          </div>
        </div>
        <div className="q-col">
          <div className="q-h q-col-h">
            <span className="av sm"><img data-agent-avatar="monkey" src={monkeyHeadUrl} alt="" /></span>
            <b>突发</b>
          </div>
          <div className="q-list" ref={breakingListRef} onScroll={(event) => onScrollMore(event, breaking.length, setBreakingShown)}>
            {monkey.view === undefined ? <LoadingState label="读取中" minHeight={40} /> : null}
            {monkey.view?.state === 'unavailable' ? (
              <p className="q-sub">确认与线索拿不到（{monkey.view.reason}）<button className="go" type="button" onClick={monkey.reload}>再试一次</button></p>
            ) : null}
            {monkey.view?.state === 'available' && breaking.length === 0 ? <DragonWorkbenchEmpty message="最近 24 小时没有已确认的突发或线索" /> : null}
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
          </div>
        </div>
      </div>
    </>
  )
}
