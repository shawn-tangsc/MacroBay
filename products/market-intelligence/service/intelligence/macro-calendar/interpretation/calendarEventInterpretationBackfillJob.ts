import type { JobRuntime } from '@platform/jobs'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import type {
  MacroCalendarInterpretationFacts, MacroCalendarInterpretationService
} from '../macroCalendarEventInterpretationService'

/**
 * **高档事件的后台补生成**（R36 #34 第二半，「实际值落库后自动生成一次」的自动那半）。
 *
 * 为什么要有作业、而不是在写入口挂钩：标准表的写入口是唯一的、被回填与多路采集共用，
 * 在那里塞一次模型调用会把「写库」变成「写库 + 花钱」，任何一次批量回填都会顺带烧掉一批调用。
 * 作业按轮扫描：读已发布、高档、有实际值、还没有当前 `data_key` 解读的行，生成最多 N 条就收。
 *
 * 三条硬规矩：
 * - **只补高档**：档是判出来的（`importanceGrade`），低档与未分级不在这里出现；
 * - **失败不重试**：`auto` 路径碰上失败标记就停（重试属于读者的动作），否则每个周期都重烧一次；
 * - **有上限**：一轮最多 `batchSize` 条，排 10 分钟一次——月度高档事件十几条，几轮就追平。
 */
export const CALENDAR_EVENT_INTERPRETATION_JOB_ID = 'market-intelligence.calendar-event-interpretation'

export const CALENDAR_EVENT_INTERPRETATION_INTERVAL_MS = 10 * 60_000

export function calendarEventInterpretationDefinition(): Readonly<Record<string, unknown>> {
  return {
    id: CALENDAR_EVENT_INTERPRETATION_JOB_ID,
    owner: 'product' as const,
    productId: 'market-intelligence',
    handlerId: CALENDAR_EVENT_INTERPRETATION_JOB_ID,
    // 作业名必须双语：运行日志与定时任务页直接显示它。
    title: { 'zh-CN': '日历高档事件解读补生成', 'en-US': 'Calendar high-tier interpretation backfill' },
    audience: 'internal' as const,
    trigger: { kind: 'interval' as const, intervalMs: CALENDAR_EVENT_INTERPRETATION_INTERVAL_MS, anchor: 'lastComplete' as const },
    payload: {}
  }
}

export type CalendarInterpretationBackfillDeps = Readonly<{
  /**
   * **有效事件读口**（与月页/详情同一份，2026-12-10 事故）：返回该月里「已发布 + 已有合并后
   * 实际值」的事件行。以前读 `mi_macro_calendar_revisions` 的 `lifecycle_state`，真库里
   * 只有 9 行 released，今天发布的 CPI 在那一张表里是 scheduled——于是永远进不了候选。
   */
  readEffectiveMonth: (input: Readonly<{ month: string; asOf: string; locale: 'zh-CN' | 'en-US' }>) => readonly MarketCalendarEvent[]
  interpretation: Pick<MacroCalendarInterpretationService, 'read' | 'backfill'>
  now?: () => string
  readLocale: () => Promise<'zh-CN' | 'en-US'>
  /** 一轮最多生成几条：给模型调用留余量，也让作业时长可控。 */
  batchSize?: number
  log?: (line: Readonly<{ marker: string; generated: number; skipped: number; candidates: number }>) => void
}>

export type CalendarInterpretationBackfillReport = Readonly<{
  candidates: number
  generated: number
  skipped: number
}>

const defaultBatchSize = 3


export function registerCalendarEventInterpretationBackfill(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule'>,
  deps: CalendarInterpretationBackfillDeps
): Readonly<{ runOnce: () => Promise<CalendarInterpretationBackfillReport> }> {
  const runOnce = async (): Promise<CalendarInterpretationBackfillReport> => {
    const now = deps.now?.() ?? new Date().toISOString()
    const locale = await deps.readLocale()
    const candidates = highTierCandidates(deps, now, locale)
    let generated = 0
    let skipped = 0
    /**
     * **先过滤再截断**（2026-12-10 的真 bug）：以前先 `slice(0, batchSize)` 再看状态，
     * 一旦前三条已经 `ready`，后面每条候选永远轮不到——2043 轮运行只产出 2 篇就是这个原因。
     * 现在把整月候选逐条读一遍，`ready` 的只计数、不再花调用；剩下的才按上限取前几条去生成。
     */
    const pending: CalendarInterpretationCandidate[] = []
    for (const candidate of candidates) {
      try {
        if (deps.interpretation.read({ eventKey: candidate.eventKey, locale }, candidate.facts).state === 'ready') {
          skipped += 1
          continue
        }
        pending.push(candidate)
      } catch {
        skipped += 1
      }
    }
    for (const candidate of pending.slice(0, deps.batchSize ?? defaultBatchSize)) {
      try {
        const result = await deps.interpretation.backfill({ eventKey: candidate.eventKey, locale }, candidate.facts)
        if (result.state === 'ready') generated += 1
        else skipped += 1
      } catch {
        // 单条失败不拖垮整轮；它会在下一轮再看一次（失败标记由生成器落，`auto` 不重试模型调用）。
        skipped += 1
      }
    }
    deps.log?.({ marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL', generated, skipped, candidates: candidates.length })
    return { candidates: candidates.length, generated, skipped }
  }

  jobRuntime.registerHandler(CALENDAR_EVENT_INTERPRETATION_JOB_ID, async () => { await runOnce() })
  jobRuntime.setSchedule(calendarEventInterpretationDefinition() as never)
  return { runOnce }
}

/** 一条候选：事件身份 + 有效事件读口给的合并值（正文与判据都按这一份）。 */
type CalendarInterpretationCandidate = Readonly<{
  eventKey: string
  facts: MacroCalendarInterpretationFacts
  scheduledDate: string
}>

/**
 * 当前月与上一个月里「已发布、有合并后的实际值、判成高档」的事件（去重后按发布日升序）。
 *
 * 三条判据都读**有效事件读口**（月页/详情同一份）：
 * - `releaseStatus === 'published'`：revisions 那一边的 lifecycle 只认计划行，不能用；
 * - `providerActual` 非空：只有预期没有实际值的不进候选（解读讲不了「这次偏了多少」）；
 * - `importance === 'high'`。
 *
 * 顺序不变；「新发布的再也轮不到」靠**先过滤再截断 + 扫满整月**解决，不靠改排序。
 */
function highTierCandidates(
  deps: CalendarInterpretationBackfillDeps,
  now: string,
  locale: 'zh-CN' | 'en-US'
): readonly CalendarInterpretationCandidate[] {
  const anchor = new Date(now)
  const months: string[] = []
  for (let offset = 1; offset >= 0; offset -= 1) {
    const start = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - offset, 1))
    months.push(start.toISOString().slice(0, 7))
  }
  const byKey = new Map<string, CalendarInterpretationCandidate>()
  for (const month of months) {
    for (const event of deps.readEffectiveMonth({ month, asOf: now, locale })) {
      if (event.releaseStatus !== 'published') continue
      if (event.importance !== 'high') continue
      const actual = event.providerActual?.displayValue
      if (actual === undefined || actual.trim() === '') continue
      // 解读的身份是「指标码.期次」（与 revisions 的 eventKey 同一形状）；缺一个就不猜。
      if (event.eventNameKey === undefined || event.periodKey === undefined) continue
      const eventKey = `${event.eventNameKey}.${event.periodKey}`
      const scheduledDate = event.scheduledAt.slice(0, 10)
      byKey.set(eventKey, Object.freeze({
        eventKey,
        scheduledDate,
        facts: Object.freeze({
          actual,
          ...(event.providerPrevious?.displayValue === undefined
            ? {} : { previous: event.providerPrevious.displayValue }),
          ...(event.consensus?.displayValue === undefined ? {} : { consensus: event.consensus.displayValue }),
          scheduledDate
        })
      }))
    }
  }
  return [...byKey.values()].sort((left, right) => left.scheduledDate.localeCompare(right.scheduledDate))
}