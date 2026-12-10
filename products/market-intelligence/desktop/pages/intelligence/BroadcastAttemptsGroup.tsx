import { useState } from 'react'
import { Button } from 'antd'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { LoadingSpinner } from '@platform/ui/components/loading'
import { fillLabelParams } from '@platform/ui/components/textKeyParams'
import { formatShellYearMonth } from '@platform/ui/time/shellTimeFormat'

import type { MarketAnalysisBroadcastAttempt, MarketAnalysisBroadcastTier } from '../../shared/ipc/marketAnalysisTimelineViews'
import { broadcastAttemptBatches, broadcastAttemptsHaveFailure, type BroadcastAttemptBatch, type BroadcastAttemptInBatch } from './broadcastAttemptsModel'

import type { CalendarBroadcastRetryOutcome } from '../../shared/ipc/calendarBroadcastRetryClient'

import './broadcastAttempts.css'

/**
 * 殿里的「播报尝试」复盘区（界面设计 2026-12-09 签的形态，Chief 同轮改一处字号）。
 *
 * 位置与边界：放在「已发布」列表**之后**的独立折叠组里，与已发布那一栏是两个容器。
 * **失败尝试永远不混进已发布列表**：那一栏只读 `broadcasts`（delivered），这一区读 `broadcastAttempts`。
 *
 * 形态（照签的规格）：
 * - 头行 `播报尝试 · {n} 次`；全成功时右侧写 `{n} 次全部交付`，且默认收起；
 * - 同一批（同 `scheduledAt` + `triggerMode`）归一组，组头 `12-04 21:30 · 手动 · 试了 3 次，1 次交付`；
 * - 行 `时间 · 档位 · 对象 · 结果 · 第 k 次`，批内按提交时刻升序；
 * - 只有「我们做了但失败」的**失败码那几个字**用 `--danger`，整行不染；
 * - 行只读；交付成功那一行沿用「在日历中打开」，失败行不是按钮（不假点击）。
 *
 * 一次都没试过（`attempts` 为空）→ 整块不渲染：那不是空态，是没有这件事。
 */
export type BroadcastAttemptsText = Readonly<{
  title: string
  allDeliveredMeta: string
  batchHeader: string
  batchHeaderAllDelivered: string
  triggerMode: Readonly<{ manual: string; auto: string }>
  attemptNo: string
  delivered: string
  failed: string
  objectMany: string
  objectCountOnly: string
  tiers: Readonly<Record<MarketAnalysisBroadcastTier, string>>
  /** 失败行行尾的「再试一次」；重试中换成旋转环 + 这句话。 */
  retry: string
  retrying: string
  retried: string
}>

export type BroadcastAttemptsGroupProps = Readonly<{
  /** 全部尝试；缺席或空数组＝不渲染整块。 */
  attempts?: readonly MarketAnalysisBroadcastAttempt[]
  text: BroadcastAttemptsText
  resolveText: (key: string) => string
  /** 读者时区里的紧凑时刻（`formatShellClock`）：同天 `21:30`、跨天 `12-04 21:30`。 */
  formatClock: (instant: string) => string | null
  /** 读者时区：交付成功那一行要算出该打开哪个月。 */
  timeZone: string
  /** 交付成功那一行的唯一动作：与已发布那一栏同一个行为。 */
  onOpenCalendar?: (month: string) => void
  /**
   * 失败行行尾的「再试一次」：按批（`scheduledAt + triggerMode`）再发一次。
   * 写入口在主进程（与自动播报同一个 submit / recordBroadcast），这里只发起与显示结果。
   */
  onRetry?: (target: Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto' }>) => Promise<CalendarBroadcastRetryOutcome>
  /**
   * 重试成功后就地回读一次（用户 2026-12-10）：让新尝试行马上出现，不用重开抽屉。
   * 回读必须是「在旧数据之上刷新」（`refreshing`），不许把整块时间轴打回 loading。
   */
  onRefresh?: () => void
}>

/** 对象那一格：单条写名字；多条写「第一条 等 N 条」；没有对象名时只报条数（不编名字）。 */
function objectsOf(attempt: MarketAnalysisBroadcastAttempt, text: BroadcastAttemptsText): string {
  const count = Math.max(attempt.itemCount, attempt.items.length)
  const first = attempt.items[0]
  if (first === undefined) return fillLabelParams(text.objectCountOnly, { count: String(count) })
  if (count <= 1) return first
  return fillLabelParams(text.objectMany, { name: first, count: String(count) })
}

function calendarMonthOf(scheduledAt: string, timeZone: string): string | undefined {
  const parsed = Date.parse(scheduledAt)
  return Number.isFinite(parsed) ? formatShellYearMonth(new Date(parsed), timeZone) : undefined
}

function attemptCells(attempt: BroadcastAttemptInBatch, text: BroadcastAttemptsText, formatClock: (instant: string) => string | null) {
  const time = formatClock(attempt.occurredAt) ?? ''
  const failureCode = attempt.failureCode
  return <>
    <span className="mi-broadcast-attempts__time">{time}</span>
    <span className="mi-broadcast-attempts__tier">{text.tiers[attempt.tier]}</span>
    <span className="mi-broadcast-attempts__objects" title={objectsOf(attempt, text)}>{objectsOf(attempt, text)}</span>
    <span className="mi-broadcast-attempts__result">
      {attempt.submitState === 'failed'
        ? <>
          {text.failed}
          {/* 只有失败码这几个字用 --danger：整行染色会把「第几次」也读成故障。 */}
          {failureCode === null ? null : <>{' · '}<span className="mi-broadcast-attempts__failure-code">{failureCode}</span></>}
        </>
        : text.delivered}
    </span>
    <span className="mi-broadcast-attempts__seq">{fillLabelParams(text.attemptNo, { n: String(attempt.attemptNo) })}</span>
  </>
}

export function BroadcastAttemptsGroup(props: BroadcastAttemptsGroupProps): React.ReactElement | null {
  const { attempts, text, resolveText, formatClock, timeZone, onOpenCalendar } = props
  const hasFailure = attempts === undefined ? false : broadcastAttemptsHaveFailure(attempts)
  // 默认开合：有任一失败 → 展开（失败码是唯一复盘线索，不该被折叠埋掉）；全成功 → 收起。
  const [open, setOpen] = useState(hasFailure)
  /**
   * 数据是异步到的：组件先以「没有尝试」挂载，失败那一行随后才到。只在 `hasFailure` **变化**
   * 的那一刻重定默认态——读者自己收起过之后，同样的数据刷新不再把它弹开。
   */
  const [seenFailure, setSeenFailure] = useState(hasFailure)
  /**
   * 重试状态**按批**记（不是按行）：同一批的两条失败行点哪一条都是重排这一批，
   * 结果出来后两条的动作位一致变「已重试」。
   *
   * 这个 state 必须在「一次都没试过就早退」**之前**声明：数据是异步到的，先空后满会改变
   * 这次渲染的 hook 数量（React 直接报 rendered more hooks than during the previous render）。
   */
  const [retryStates, setRetryStates] = useState<Readonly<Record<string, 'retrying' | 'retried'>>>({})
  if (hasFailure !== seenFailure) {
    setSeenFailure(hasFailure)
    setOpen(hasFailure)
  }
  // 一次都没试过：没有这件事，不画空态。
  if (attempts === undefined || attempts.length === 0) return null
  const batches = broadcastAttemptBatches(attempts)
  const openTemplate = resolveText('pages.intelligence.portal.analysisTimeline.openCalendarBroadcast')
  const runRetry = (batch: BroadcastAttemptBatch): void => {
    if (props.onRetry === undefined || retryStates[batch.key] !== undefined) return
    setRetryStates((current) => ({ ...current, [batch.key]: 'retrying' }))
    void props.onRetry({ scheduledAt: batch.scheduledAt, triggerMode: batch.triggerMode })
      .then((outcome) => {
        // 主进程说「已发出去」才变「已重试」；被拒/没成变回可点，读者还能再试。
        setRetryStates((current) => outcome.state === 'queued'
          ? { ...current, [batch.key]: 'retried' }
          : Object.fromEntries(Object.entries(current).filter(([key]) => key !== batch.key)))
        if (outcome.state === 'queued') props.onRefresh?.()
      })
      .catch(() => {
        setRetryStates((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== batch.key)))
      })
  }
  return <div className="mi-broadcast-attempts">
    <CollapsibleGroup
      maxBodyHeight={null}
      metaText={hasFailure ? undefined : fillLabelParams(text.allDeliveredMeta, { count: String(attempts.length) })}
      onOpenChange={setOpen}
      open={open}
      resolveText={resolveText}
      titleText={fillLabelParams(text.title, { count: String(attempts.length) })}
    >
      {batches.map((batch) => <section className="mi-broadcast-attempts__batch" key={batch.key}>
        <p className="mi-broadcast-attempts__batch-head">
          {batch.failedCount === 0
            ? fillLabelParams(text.batchHeaderAllDelivered, {
              time: formatClock(batch.scheduledAt) ?? '',
              mode: text.triggerMode[batch.triggerMode],
              attempts: String(batch.attempts.length)
            })
            : fillLabelParams(text.batchHeader, {
              time: formatClock(batch.scheduledAt) ?? '',
              mode: text.triggerMode[batch.triggerMode],
              attempts: String(batch.attempts.length),
              delivered: String(batch.deliveredCount)
            })}
        </p>
        <ul className="mi-broadcast-attempts__rows">
          {batch.attempts.map((attempt) => {
            const month = attempt.submitState === 'delivered' ? calendarMonthOf(attempt.scheduledAt, timeZone) : undefined
            const followed = month === undefined || onOpenCalendar === undefined
            /**
             * 失败行行尾的动作（界面设计 2026-12-10）：已交付行**不给**入口；
             * 重试中换成旋转环 +「重试中」并禁用（防连点）；成功过的那一批写「已重试」。
             */
            const retryState = retryStates[batch.key]
            const retrySlot = attempt.submitState !== 'failed' || props.onRetry === undefined ? null
              : <span className="mi-broadcast-attempts__retry" data-retry-slot data-retry-state={retryState ?? 'idle'}>
                {retryState === 'retried'
                  ? <span className="mi-broadcast-attempts__retry-done">{text.retried}</span>
                  : retryState === 'retrying'
                    ? <><LoadingSpinner size="sm" /><span>{text.retrying}</span></>
                    : <Button className="text-action" disabled={false} onClick={() => runRetry(batch)}
                      size="small" type="text">{text.retry}</Button>}
              </span>
            // 交付成功那一行 = 一个动作（去日历看那一场）：整行可点、补可访问名；失败行是纯文本。
            return <li className="mi-broadcast-attempts__item" key={attempt.id}>
              {followed
                ? <div className="mi-broadcast-attempts__row">{attemptCells(attempt, text, formatClock)}{retrySlot}</div>
                : <button
                  aria-label={fillLabelParams(openTemplate, { time: formatClock(attempt.occurredAt) ?? '' })}
                  className="mi-broadcast-attempts__row mi-broadcast-attempts__row--action"
                  onClick={() => onOpenCalendar(month)}
                  type="button"
                >
                  {attemptCells(attempt, text, formatClock)}
                </button>}
            </li>
          })}
        </ul>
      </section>)}
    </CollapsibleGroup>
  </div>
}
