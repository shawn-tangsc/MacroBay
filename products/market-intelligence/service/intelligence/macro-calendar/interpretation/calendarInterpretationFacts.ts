import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import type { MacroCalendarInterpretationFacts } from '../macroCalendarEventInterpretationService'

/**
 * 有效事件（月页/详情那一份读口）→ 解读要的事实。**只有这一处**：补生成从候选里取、读者点按钮时
 * 按 UUID 反查后取，两路都走它，正文与判据才会永远一致（两处各拼一份，值一列就会一边有、一边没有）。
 */
export function interpretationFactsOfEvent(event: MarketCalendarEvent): MacroCalendarInterpretationFacts | undefined {
  // 缺指标键或期次＝这条事件拼不出「哪一期的哪个指标」，不猜，交给调用方报解析不出。
  if (event.eventNameKey === undefined || event.eventNameKey.trim() === '') return undefined
  if (event.periodKey === undefined || event.periodKey.trim() === '') return undefined
  return Object.freeze({
    // 没有实际值也照原样交出去（空串）：服务侧据此报 `no-actual`，而不是把它说成「事件不存在」。
    actual: event.providerActual?.displayValue ?? '',
    ...(event.providerPrevious?.displayValue === undefined
      ? {} : { previous: event.providerPrevious.displayValue }),
    ...(event.consensus?.displayValue === undefined ? {} : { consensus: event.consensus.displayValue }),
    scheduledDate: event.scheduledAt.slice(0, 10),
    metricKey: event.eventNameKey,
    title: event.title,
    ...(event.countryCode === null ? {} : { country: event.countryCode }),
    ...(event.importance === undefined ? {} : { importance: event.importance }),
    // revisions 那侧的键写 `2026-M10`，标准事件的期次写 `2026-10`：换一处拼就会查不到那一行。
    periodKey: revisionPeriodKeyOf(event.periodKey),
    sourceLabel: event.source
  })
}

/**
 * 期次改成 revisions 的形状：标准事件写 `2026-10`，revisions 的 `event_key` 写 `2026-M10`。
 * 事件身份要靠它拼（不一致就查不到那一条，2026-12-10 三个候选正是这样被跳过的）。
 * 日频期次（`2026-12-05`）不是「年-月」，原样保留。
 */
export function revisionPeriodKeyOf(periodKey: string): string {
  const monthly = /^(\d{4})-(\d{2})$/u.exec(periodKey)
  return monthly === null ? periodKey : `${monthly[1]}-M${monthly[2]}`
}
