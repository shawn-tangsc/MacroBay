import type { DatabaseSync } from 'node:sqlite'

import { readCalendarDayNotes } from '@capabilities/event-watch/browser'
import type { UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'
import {
  marketStructureSchedule, type MarketStructureDay, type MarketStructureOverride,
  type MarketStructureRange, type MarketStructureRuleId
} from '@capabilities/event-watch/browser'
import { upsertCalendarStandardRow } from '@capabilities/event-watch/browser'

/**
 * 把「国际市场规则日程」写进标准表（架构师 2026-11 裁形状，Chief 分给这一半）。
 *
 * 三条硬约束，改之前先读：
 * 1. **写的是普通事件行**：`row_kind='release'`、`event_type='financial-event'`、`countryCode='GLB'`、
 *    `period_key` 取日期、`values_json='{}'`、`value_state='missing'`、`status='scheduled'`，
 *    **只走 `upsertCalendarStandardRow`**。不新增 `row_kind` 档——现有一批读口按 `'release'` 过滤，
 *    另立一档就是「分析读得到、界面读不到」。
 * 2. **同一天来源已有同义标记时不写规则行**（Chief 2026-11 定）：半日市那天 `mi_calendar_day_notes`
 *    已有 `early-close`（或 `closed`/`holiday`）就不再生成第二条——显示只出一次、来源优先
 *    （来源还带 13:00 收盘）。两边数据都留：我们只是不写重复那一行。
 * 3. **`basis` 落在 `parser_version` 上**：标准表没有 `basis` 列，而排查要一眼看出「这天是规则算的
 *    还是官方覆盖行给的」。规则行写 `market-structure-rule-v1`，覆盖行写 `market-structure-override-v1`。
 *
 * 不在这里做事：月格角标、当日列表分组、区间条——那是界面那一半（日历线）。
 */
export const marketStructurePolicy = Object.freeze({
  /** 全球事件：`GLB` 是契约允许的辖区，不能落 `US`（否则会进「美国」分组）。 */
  countryCode: 'GLB',
  eventType: 'financial-event' as const,
  rowKind: 'release' as const,
  valueState: 'missing' as const,
  status: 'scheduled' as const,
  /** 与期权到期同一口径：写未来 14 个月，跑一次够用一年。 */
  monthsAhead: 14,
  providerId: 'market-structure-rule',
  ruleParserVersion: 'market-structure-rule-v1',
  overrideParserVersion: 'market-structure-override-v1',
  /** 源内稳定 id 的前缀：一条日程 = 一个身份（规则 id + 日期由 `metric_key`/`period_key` 承担）。 */
  sourceEventIdPrefix: 'market-structure:'
})

/**
 * 规则 → 事件码。**只有这一处映射**：读侧、写侧、用例都调它，不各拼一次。
 * 与期权到期同一个码形（`evt.*`），这样「事件型」的过滤、图标、分组都不必为它开新分支。
 */
const EVENT_KEY_BY_RULE: Readonly<Record<MarketStructureRuleId, string>> = Object.freeze({
  'market.quad-witching': 'evt.quad-witching',
  'market.index-rebalance-quarterly': 'evt.index-rebalance-quarterly',
  'market.index-rebalance-annual': 'evt.index-rebalance-annual',
  'market.index-reconstitution-annual': 'evt.index-reconstitution-annual',
  'market.index-rebalance-mid-quarter': 'evt.index-rebalance-mid-quarter',
  'market.monthly-options-expiry': 'evt.options-expiry',
  'market.half-day-thanksgiving-next': 'evt.half-day-thanksgiving-next',
  'market.half-day-christmas-eve': 'evt.half-day-christmas-eve',
  'market.black-friday': 'evt.black-friday'
})

/** 半日市这一类：来源也会给同一天的标记，写之前要查重。 */
const HALF_DAY_RULES: ReadonlySet<MarketStructureRuleId> = new Set<MarketStructureRuleId>([
  'market.half-day-thanksgiving-next', 'market.half-day-christmas-eve'
])

export function marketStructureEventKey(ruleId: MarketStructureRuleId): string {
  return EVENT_KEY_BY_RULE[ruleId]
}

/**
 * **结构日事件码，顺序即优先级**（Chief 2026-12-01）：同一天有几条结构日时，格子里把它们连成一行、
 * 当日列表那一组也按这个顺序排；读者最关心的是四巫日，所以它在最前。
 *
 * 这一份同时是「哪些码算结构日」的集合。放在写入侧，是因为规则 id → 事件码的映射本来就只在这里；
 * 渲染层两处（月格、当日列表）都读这一份，不许各写一张表——各写一张，排名迟早一处一个说法。
 */
export const marketStructureNamePriority: readonly string[] = Object.freeze([
  'evt.quad-witching',
  'evt.index-rebalance-quarterly',
  'evt.index-rebalance-annual',
  'evt.index-reconstitution-annual',
  'evt.index-rebalance-mid-quarter',
  'evt.black-friday'
])

/** 哪些事件码算「结构日」（不含顺序含义的读法；集合就是上面那份表）。 */
export const marketStructureEventKeys: readonly string[] = marketStructureNamePriority

/** 这一行的排序位次：越小越靠前，不认识的码排最后。 */
export function marketStructurePriorityOf(eventNameKey: string | undefined): number {
  const index = eventNameKey === undefined ? -1 : marketStructureNamePriority.indexOf(eventNameKey)
  return index < 0 ? marketStructureNamePriority.length : index
}

/** 一条事件是不是结构日：**判据只有这一个**，月格、当日列表、时钟环都问它。 */
export function isMarketStructureEvent(event: Readonly<{ eventNameKey?: string }>): boolean {
  return event.eventNameKey !== undefined && marketStructureEventKeys.includes(event.eventNameKey)
}

export type MarketStructureWriteResult = Readonly<{
  /** 实际写进标准表的条数（不含被来源标记挡下的）。 */
  written: number
  days: readonly MarketStructureDay[]
  /** 因为来源当天已有同义标记而没写的：日期 + 原因，日志与用例都要看得见。 */
  skippedBySourceMarker: readonly Readonly<{ ruleId: MarketStructureRuleId; day: string }>[]
  /** 区间类只回给调用方记日志，不写行（区间不是一个日期）。 */
  ranges: readonly MarketStructureRange[]
  overridden: readonly MarketStructureDay[]
}>

/** 窗口内每一天「来源有没有标记」：按月的读口一次一个月，与页面同一份数据。 */
function sourceMarkedDays(database: DatabaseSync, days: readonly string[]): ReadonlySet<string> {
  const months = [...new Set(days.map((day) => day.slice(0, 7)))]
  const marked = new Set<string>()
  for (const month of months) {
    for (const note of readCalendarDayNotes(database, month).notes) marked.add(note.day)
  }
  return marked
}

/**
 * 生成并写入未来 14 个月的规则日程。**幂等**：同一身份 upsert 不新增行，第二遍行数不变。
 *
 * 返回值里的 `days` 是真正写进去的那些（已去掉被来源标记挡下的），`skippedBySourceMarker`
 * 单独列出来——「今天没写」必须能和「今天没有这条规则」分开看。
 */
export function writeMarketStructureSchedule(
  database: DatabaseSync,
  input: Readonly<{
    now: string
    months?: number
    overrides?: readonly MarketStructureOverride[]
    /** 休市表：半日市那天是不是交易日要按它判（源给的休市）。 */
    closures?: UsEquityTradingDayClosures
    /** 往前看几天补历史（默认 60；只补缺、不改已有）。 */
    lookbackDays?: number
  }>
): MarketStructureWriteResult {
  /**
   * **回看窗口**（Chief 2026-11-30）：规则一直在加（黑五就是后补的），只从「今天」往后写，
   * 窗口内已经过去的那几天就永远是空的——11-27 少了结构日行、月格只剩半日市红框。
   * 从今天往前看 `lookbackDays` 天开始算，写库仍是幂等（`insert or ignore` 走同一入口），
   * 已存在的行不会变，缺的那几天才会补上。
   */
  const afterDay = new Date(Date.parse(`${input.now.slice(0, 10)}T00:00:00.000Z`) - (input.lookbackDays ?? 0) * 86_400_000)
    .toISOString().slice(0, 10)
  const schedule = marketStructureSchedule({
    afterDay,
    ...(input.months === undefined ? {} : { months: input.months }),
    ...(input.overrides === undefined ? {} : { overrides: input.overrides }),
    ...(input.closures === undefined ? {} : { closures: input.closures })
  })
  const halfDays = schedule.days.filter((day) => HALF_DAY_RULES.has(day.ruleId))
  const marked = halfDays.length === 0 ? new Set<string>() : sourceMarkedDays(database, halfDays.map((day) => day.day))
  const written: MarketStructureDay[] = []
  const skipped: Array<Readonly<{ ruleId: MarketStructureRuleId; day: string }>> = []
  for (const day of schedule.days) {
    if (HALF_DAY_RULES.has(day.ruleId) && marked.has(day.day)) {
      // 来源已经有这一天的标记（半日市/休市）：不写第二条，来源优先。
      skipped.push(Object.freeze({ ruleId: day.ruleId, day: day.day }))
      continue
    }
    upsertCalendarStandardRow(database, {
      countryCode: marketStructurePolicy.countryCode,
      metricKey: marketStructureEventKey(day.ruleId),
      periodKey: day.day,
      scheduledDate: day.day,
      firstScheduledDate: day.day,
      // 规则只给日期：没有时刻就不编一个（`date` 精度，读者看到的是「发布时间未公布」那一套）。
      timePrecision: 'date',
      status: marketStructurePolicy.status,
      valuesJson: '{}',
      valueState: marketStructurePolicy.valueState,
      eventType: marketStructurePolicy.eventType,
      rowKind: marketStructurePolicy.rowKind,
      sourceProviderId: marketStructurePolicy.providerId,
      // 相位进源内 id：同一天同一族可能有多行（执行/生效不撞），但重跑必须认回同一行。
      sourceEventId: `${marketStructurePolicy.sourceEventIdPrefix}${day.ruleId}:${day.day}:${day.phase}`,
      /** 同族身份、相位、日内时点、日期出处（架构师 2026-12-02）：四条一起写，缺一条就退回「靠猜」。 */
      familyKey: day.familyKey,
      phase: day.phase,
      dayTiming: day.dayTiming,
      dateBasis: day.dateBasis,
      parserVersion: day.basis === 'override'
        ? marketStructurePolicy.overrideParserVersion
        : marketStructurePolicy.ruleParserVersion,
      observedAt: input.now,
      firstSeenAt: input.now
    })
    written.push(day)
  }
  return Object.freeze({
    written: written.length,
    days: Object.freeze(written),
    skippedBySourceMarker: Object.freeze(skipped),
    ranges: schedule.ranges,
    overridden: Object.freeze(schedule.days.filter((day) => day.basis === 'override'))
  })
}
