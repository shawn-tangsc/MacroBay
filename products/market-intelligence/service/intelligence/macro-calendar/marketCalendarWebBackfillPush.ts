import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import {
  buildCalendarValueFilledRequest, calendarValueFilledRuleBlock, renderCalendarValueFilledNotification,
  type CalendarValueFilledFacts, type CalendarValueFilledJudgement
} from './calendarValueFilledJudge'
import type { WebBackfillRow } from '@capabilities/event-watch/browser'
import { domainOfSourceUrl } from '@capabilities/event-watch/browser'
import { tierOfMetricKey } from '@capabilities/event-watch/browser'

/**
 * **补到值之后「该不该推给读者」**（用户 2026-12-11：由丑牛自己判断，不是一张规则表）。
 *
 * 从 `marketCalendarWebBackfillDispatch.ts` 抽出来（那份文件贴着 500 行线）：这一支只管
 * 「值已经写进展示层之后」的事，与派单、队列、重试那一半本来就无关。
 *
 * 顺序是有意的：**硬闸 → 判断 → 提交**。被免打扰或本小时已满时连一次模型调用都不该花；
 * 判断不可用（没接模型 / 失败 / 输出不合形状）则**不推**并留 `judge-unavailable`。
 * 三种「不推」都把理由带回去写殿行，让「判断过」与「没看」分得开。
 */

/**
 * 三样接线都由装配处注入，缺任何一样都**不推**（判断不了不许默认推）：
 * - `judgeValueFilled`：一次短问；`undefined` ＝ 判断不可用；
 * - `submitNotification`：只送手机的那条提交口；
 * - `pushGate`：三条硬闸的事实口（免打扰 / 本小时已推数 / 同值是否推过）。
 *   免打扰与「同事件同测度同值」平台本来就在判（去重键就在请求里），这里只算每小时上限。
 */
export type WebBackfillPushDeps = Readonly<{
  judgeValueFilled?: (facts: CalendarValueFilledFacts) => Promise<CalendarValueFilledJudgement | undefined>
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
  pushGate?: (facts: CalendarValueFilledFacts) =>
    Promise<Readonly<{ quietHours: boolean; pushesThisHour: number; duplicate: boolean }>>
    | Readonly<{ quietHours: boolean; pushesThisHour: number; duplicate: boolean }>
}>

/** 这一问的结论（随派单结果一起回给殿行）。 */
export type CalendarValueFilledPushOutcome = Readonly<{
  decision?: 'push' | 'skip' | 'judge-unavailable'
  reason: string
  state: 'submitted' | 'push-failed' | 'skip' | 'judge-unavailable' | `push-blocked:${string}`
}>

/** 补值推送的开关：**永久关**，理由与判据见 `pushAfterFound` 开头。 */
export const calendarValueFilledPushPolicy = Object.freeze({ disabled: true })

export async function pushAfterFound(
  input: WebBackfillPushDeps & Readonly<{
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  }>,
  found: Readonly<{
    row: WebBackfillRow
    identity: Readonly<{ metric: string; period: string }>
    value: string
    sourceUrl: string | undefined
    attemptedAt: string
    nowMs: number
  }>
): Promise<CalendarValueFilledPushOutcome> {
  /**
   * **补值不做任何推送**（用户 2026-12-15：「补值最多补往前一个月，而且不做任何推送」）。
   *
   * 停用**调用**、保留**登记**：`market-intelligence.calendar.value-filled` 仍留在
   * `notificationApprovals` / `notificationEventKeys` / manifest 里（批准表只有签署人能改，
   * 不替签署人删行），但这条路从此**一次都不提交**——不花那次判断模型调用、不进手机、
   * 不进通知中心。补到值只在殿行与日历事件详情里可见。
   * 判据：一次 found 之后 `judgeValueFilled` 0 次、`submitNotification` 0 次。
   */
  if (calendarValueFilledPushPolicy.disabled) {
    input.log?.('info', 'macro-calendar.web-backfill.push-disabled', { value: found.value })
    return Object.freeze({ state: 'skip' as const, decision: 'skip' as const,
      reason: '补值不推送（用户 2026-12-15 定）' })
  }
  const releaseMs = Date.parse(found.row.releaseAt)
  const tier = tierOfMetricKey(found.identity.metric)
  const base = {
    measure: found.row.measure, metricKey: found.identity.metric, periodKey: found.identity.period,
    value: found.value, readerHasValue: false,
    ...(tier === 1 || tier === 2 ? { tier } : {}),
    ...(Number.isNaN(releaseMs) ? {} : { releaseMinutesFromNow: Math.round((releaseMs - found.nowMs) / 60_000) })
  } as const
  const gate = input.pushGate === undefined ? undefined
    : await input.pushGate({ ...base, pushedTodayCount: 0 })
  const facts = gate ?? { quietHours: false, pushesThisHour: 0, duplicate: false }
  const blocked = calendarValueFilledRuleBlock(facts)
  if (blocked !== undefined) {
    input.log?.('info', 'macro-calendar.web-backfill.push-blocked', { measure: found.row.measure, blocked })
    return Object.freeze({ state: `push-blocked:${blocked}` as const, reason: `硬闸挡下：${blocked}` })
  }
  const judgement = input.judgeValueFilled === undefined
    ? undefined
    : await input.judgeValueFilled({ ...base, pushedTodayCount: facts.pushesThisHour })
  if (judgement === undefined) {
    input.log?.('info', 'macro-calendar.web-backfill.judge-unavailable', { measure: found.row.measure })
    return Object.freeze({ state: 'judge-unavailable' as const, decision: 'judge-unavailable' as const,
      reason: '判断不可用（模型失败 / 超时 / 输出不合形状），按口径不推' })
  }
  if (judgement.decision === 'skip') {
    return Object.freeze({ state: 'skip' as const, decision: 'skip' as const, reason: judgement.reason })
  }
  const content = renderCalendarValueFilledNotification({
    eventName: found.identity.metric, periodKey: found.identity.period,
    items: [{ measure: found.row.measure, value: found.value,
      domain: found.sourceUrl === undefined ? 'unknown' : domainOfSourceUrl(found.sourceUrl) ?? 'unknown' }]
  })
  if (input.submitNotification === undefined || content === undefined) {
    return Object.freeze({ state: 'judge-unavailable' as const, decision: 'judge-unavailable' as const,
      reason: '判断要推，但推送口或正文不可用，按口径不推' })
  }
  try {
    await input.submitNotification(buildCalendarValueFilledRequest({
      eventKey: found.row.valueKey, content, occurredAt: found.attemptedAt,
      items: [{ measure: found.row.measure, value: found.value }]
    }))
    return Object.freeze({ state: 'submitted' as const, decision: 'push' as const, reason: judgement.reason })
  } catch (error) {
    // 值已经写进展示层：推送失败只记具名原因，**绝不回滚**。
    const reason = error instanceof Error ? error.message : 'threw'
    input.log?.('warn', 'macro-calendar.web-backfill.push-failed', { measure: found.row.measure, reason })
    return Object.freeze({ state: 'push-failed' as const, decision: 'push' as const, reason })
  }
}
