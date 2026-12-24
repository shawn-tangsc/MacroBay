import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'

import type { MarketCalendarDayNote, MarketCalendarOptionsExpiry } from '../contracts/marketCalendarPageFieldContracts'
import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type { MarketCalendarPage, MarketCalendarSource } from '../contracts/marketCalendarQueryContracts'
import { marketCalendarPublicPolicy } from '../contracts/marketCalendarQueryContracts'
import { standardRowsToMarketEvents, type StandardEventContext } from './marketCalendarStandardEventAdapter'
import { readStandardCalendarEventByKey, readStandardCalendarMonth, type StandardMonthRow }
  from './marketCalendarStandardMonthRead'
import { calendarFeedRegistry } from './calendarFeedRegistry'
import { optionsExpiryDaysForMonth, optionsExpiryEventsOf } from './macroCalendarMonthLevelProviders'
import { feedLiveness, readProviderLastBatches, type CalendarFeedLiveness } from './marketCalendarFeedLiveness'

/**
 * **月查询接在标准表上**（S2 的最后一刀）：对外仍是 `MarketCalendarPage`，调用方一行不改。
 *
 * 四件契约必须逐条满足，缺一条校验就判 invalid：
 * 1. **分页**：`maximumEvents = 100`，一个月 426 行，不分页直接违约；游标必须是 UUID 形状
 *    （`page-2` 这种自造串同样 invalid），所以游标是服务端签发的随机 UUID，映射回偏移。
 * 2. **`sources` 恰好三条、顺序对齐 `kinds`**，每条的 `status` 取闭集：读到了但有行 → `success`；
 *    读到了这一类一行都没有 → `success-empty`；整次查询失败 → 返回 `unavailable` 页，
 *    **不能混成 `success`**（那就是谎报「市场安静」）。
 * 3. **月内校验**：每条 `scheduledAt` 必须以查询月前缀开头（`2026-11-`），越界行不许进页。
 * 4. `sourceObservedAt <= asOf`：这一条在写入端保证（观测时刻不早于查询时刻），读侧再挡一次。
 */
export type StandardMonthPageReader = Readonly<{
  queryMonth: (input: unknown) => MarketCalendarPage
  /**
   * **按事件键取这一条事件**（2026-12-13）：读者手里只有 UUID，解读请求要把它解析成
   * 「哪一条发布 + 这一期的值」。走的是同一个适配器（同一份名称/覆盖层/单位归一），
   * 不另建第二条「行 → 事件」的路——两处各写一份就会一边有覆盖层、一边没有。
   */
  queryEventByKey: (input: Readonly<{ eventKey: string; locale: 'zh' | 'en'; asOf: string }>) =>
    MarketCalendarEvent | undefined
  /**
   * **整月里属于期权到期这一族的事件**（不分页、不取页）。
   *
   * 续接 2026-11-26 的真机缺陷：这一族由规则生成，只落标准表，观测表里 0 行；渲染口那条读口
   * 按观测重建页，`events` 里没有它，规模也就没有「那些天」可问。组合层把这一份并进事件流，
   * **只并这一族**——两个 universe 混在一起会变成「同一指标两个口径」。
   *
   * **不能复用 `queryMonth`**：它按 100 条分页，而这一族的事件在 11 月这种密月里排在第 1074 位
   * （真库实测），首页根本看不到它。所以这里整月读一遍、只挑这一族。
   */
  queryOptionsExpiryEvents: (input: unknown) => readonly MarketCalendarEvent[]
}>

const isQuery = (value: unknown): value is { month: string; locale: 'zh' | 'en'; asOf: string; cursor?: string } => {
  if (typeof value !== 'object' || value === null) return false
  const input = value as Record<string, unknown>
  return typeof input.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)
    && (input.locale === 'zh' || input.locale === 'en') && typeof input.asOf === 'string'
    && (input.cursor === undefined || typeof input.cursor === 'string')
}

/** 已报过「没有来源 feed id」的月份（每进程一次）。 */
const reportedMissingFeedIdMonths = new Set<string>()

export function createStandardMonthPageReader(deps: Readonly<{
  database: DatabaseSync
  /** 名称解析由装配处给（指标码与事件码在两张名表里）。 */
  resolveTitle: StandardEventContext['resolveTitle']
  /** 兜底来源（认不出 feed id 时用）；不传就由适配器落 `unspecified`。 */
  sourceOf?: (row: { sourceProviderId: string }) => MarketCalendarEvent['source']
  limit?: number
  /** 诊断出口：默认进日志；测试可注入哨兵。 */
  onMissingSourceFeedId?: (count: number, month: string) => void
  /**
   * **当天的休市标记与三态**（R47 §5.2）。不传＝这条写入路径没带上：页面不画标记，
   * 也不假装「今天开市」——那是把不知道画成知道。
   */
  dayNotes?: (month: string) => Readonly<{
    state: 'available' | 'unavailable' | 'disabled'
    notes: readonly MarketCalendarDayNote[]
  }>
  /**
   * 期权到期的规模（R46 §6）：只问到期的那些天，一天一条。不传＝这条写入路径没带上，
   * 页面不画规模（不是「没有到期」——事件行照旧）。
   */
  optionsExpiry?: (days: readonly string[]) => readonly MarketCalendarOptionsExpiry[]
  /**
   * **读者自己填的数**（用户 2026-12-01：编辑了却改不了）。不传＝这条读路没带上覆盖层，
   * 那么保存过的值在界面上永远不会出现——写成 `rejected` 是谎，写成功后不回显才是这次的真因。
   */
  readManualValue?: StandardEventContext['readManualValue']
  /**
   * **读者改过的发布时刻**（用户 2026-12-10）：与数值覆盖同一层、同一处贴上。
   * 不传＝这条读路没带上覆盖层，那么改过的时间在月格/当日列表/播报里永远回不去源头那一份。
   */
  readManualReleaseTime?: StandardEventContext['readManualReleaseTime']
  /** 共识的「另一个数」（冲突并列），与值回补共用同一份审计。 */
  readWebConsensusAlternates?: StandardEventContext['readWebConsensusAlternates']
  /** 官网页的运行时补录（码表待核时才轮到它）。 */
  readOfficialSourceOverride?: StandardEventContext['readOfficialSourceOverride']
}>): StandardMonthPageReader {
  const contexts = new Map<string, {
    month: string; locale: 'zh' | 'en'; asOf: string; offset: number
    /** 同一串分页共用这一次整月读的结果；每页不再重算整个月。 */
    events: readonly MarketCalendarEvent[]
  }>()
  const limit = deps.limit ?? marketCalendarPublicPolicy.maximumEvents
  /**
   * **整月事件，不分页**：一次标准表读 + 一次适配。月页与「到期那一族」共用这一份，
   * 不各写一遍读法与适配参数（两处各写一份，将来改了名称解析就会只有一边生效）。
   *
   * `asOf` 必须一路带到 SQL：出口契约要求 `sourceObservedAt <= asOf`，读侧只按月切行的话，
   * 请求时刻之后才被观测到的行会混进页里、整页判非法（2026-11-30 真机回落就是这么来的）。
   */
  const eventsOf = (rows: readonly StandardMonthRow[],
    input: Readonly<{ locale: 'zh' | 'en' }>): readonly MarketCalendarEvent[] =>
    standardRowsToMarketEvents(rows, {
      locale: input.locale, resolveTitle: deps.resolveTitle,
      ...(deps.readManualValue === undefined ? {} : { readManualValue: deps.readManualValue }),
      ...(deps.readManualReleaseTime === undefined ? {} : { readManualReleaseTime: deps.readManualReleaseTime }),
      ...(deps.readWebConsensusAlternates === undefined ? {} : { readWebConsensusAlternates: deps.readWebConsensusAlternates }),
      ...(deps.readOfficialSourceOverride === undefined ? {} : { readOfficialSourceOverride: deps.readOfficialSourceOverride }),
      ...(deps.sourceOf === undefined ? {} : {
        resolveSource: (row: Readonly<{ sourceProviderId: string }>) =>
          deps.sourceOf!({ sourceProviderId: row.sourceProviderId })
      })
    })
  const monthEvents = (input: Readonly<{ month: string; locale: 'zh' | 'en'; asOf: string }>): readonly MarketCalendarEvent[] => {
    const rows = readStandardCalendarMonth(deps.database, { month: input.month, asOf: input.asOf, limit: 5_000 })
    // 月内校验：越界的行不许进页（跨月数据串进来是分页最容易犯的错）。
    return eventsOf(rows, input).filter((event) => event.scheduledAt.startsWith(`${input.month}-`))
  }
  return {
    queryMonth(input) {
      if (!isQuery(input)) return { state: 'unavailable', failureCode: 'input-invalid' }
      try {
        const cursorContext = input.cursor === undefined ? undefined : contexts.get(input.cursor)
        if (input.cursor !== undefined && (cursorContext === undefined
          || cursorContext.month !== input.month || cursorContext.locale !== input.locale || cursorContext.asOf !== input.asOf)) {
          return { state: 'unavailable', failureCode: 'input-invalid' }
        }
        const inMonth = cursorContext?.events ?? monthEvents(input)
        // **可选字段要能量出来**：`sourceFeedId` 缺了不等于「没有来源」，而是「这条写入路径没带上」。
        // 长期不为 0 就说明有路径漏了；不为 0 也不改行为（页面照出），只报数。
        const missingFeedId = inMonth.filter((event) => event.sourceFeedId === undefined).length
        // 每进程每月只记一次：月读是分页+频繁重读，以前每页每读都打，一秒几十行把终端淹了。
        if (missingFeedId > 0 && !reportedMissingFeedIdMonths.has(input.month)) {
          reportedMissingFeedIdMonths.add(input.month)
          if (deps.onMissingSourceFeedId !== undefined) deps.onMissingSourceFeedId(missingFeedId, input.month)
          else console.warn(`[macro-calendar] ${input.month} 有 ${missingFeedId} 行没有来源 feed id（写入路径未带上真值）`)
        }
        const offset = cursorContext?.offset ?? 0
        if (offset < 0) return { state: 'unavailable', failureCode: 'input-invalid' }
        const page = inMonth.slice(offset, offset + limit)
        const nextOffset = offset + page.length
        const nextCursor = nextOffset < inMonth.length ? randomUUID() : undefined
        if (nextCursor !== undefined) {
          contexts.set(nextCursor, { month: input.month, locale: input.locale, asOf: input.asOf, offset: nextOffset, events: inMonth })
          // 分页游标本就只给这一次读取用：留最近 64 个，旧游标与其整月数组一起放掉，防止常驻内存。
          while (contexts.size > 64) {
            const oldest = contexts.keys().next().value
            if (oldest === undefined) break
            contexts.delete(oldest)
          }
        }
        const dayNotes = deps.dayNotes?.(input.month)
        // 「哪些天有到期」的判据只有一处（`optionsExpiryDaysForMonth`）：事件行 ∪ 到期表里这个月有行的天。
        // 只看事件行的话，日/周档（不写事件表）永远问不到——数据在表里，界面上没有。
        const expiryDays = optionsExpiryDaysForMonth(deps.database, input.month, inMonth)
        const optionsExpiry = expiryDays.length === 0 ? undefined : deps.optionsExpiry?.(expiryDays)
        return {
          state: 'available', month: input.month, locale: input.locale, asOf: input.asOf,
          events: page, sources: sourcesOf(inMonth, input.asOf, readProviderLastBatches(deps.database)),
          // 空月要说清是「没有事件」还是「早于数据起点」：起点从库里最早一天派生，不写死在界面里。
          dataStartDate: readDataStartDate(deps.database),
          ...(optionsExpiry === undefined || optionsExpiry.length === 0 ? {} : { optionsExpiry }),
          ...(dayNotes === undefined ? {} : {
            dayNotesState: dayNotes.state,
            // 读不到 / 源被关时不带任何标记：上一年的休市挂在这一年上会被读成这一年的。
            ...(dayNotes.state === 'available' ? { dayNotes: dayNotes.notes } : {})
          }),
          ...(nextCursor === undefined ? {} : { nextCursor })
        }
      } catch {
        return { state: 'unavailable', failureCode: 'query-unavailable' }
      }
    },
    queryEventByKey(input) {
      if (typeof input.eventKey !== 'string' || input.eventKey.trim() === '') return undefined
      try {
        const row = readStandardCalendarEventByKey(deps.database, { eventKey: input.eventKey, asOf: input.asOf })
        if (row === undefined) return undefined
        return eventsOf([row], input)[0]
      } catch { return undefined }
    },
    /**
     * 到期这一族的整月读数（不分页）：见类型注释。两条过滤都与契约的页面校验同源——
     * 落在这个月、且不晚于这次读的快照——**并进来的事件不许把整页拖下水**。
     * 读不到就返回空：这里是补充事件，失败不该把已经读到的观测页也打掉。
     */
    queryOptionsExpiryEvents(input) {
      if (!isQuery(input)) return []
      try {
        return optionsExpiryEventsOf(monthEvents(input)).filter((event) => event.sourceObservedAt <= input.asOf)
      } catch { return [] }
    }
  }
}

/**
 * 三条，顺序对齐 `kinds`；「读到了但这一类没有行」与「读失败」是两种状态。
 *
 * 每条再带**出数状态**（`lastBatchAt` / `collectorSilent`）：这一类事件背后的源最近一次成功采集
 * 是什么时候、是不是已经错过好几个自己的周期。判据在 `marketCalendarFeedLiveness`，这里只把
 * 「这一类背后有哪些 feed」查出来交过去——一个 feed 都没有（例如历史行没带 `sourceFeedId`）时
 * 不下判据，不猜。
 */
function sourcesOf(
  events: readonly MarketCalendarEvent[], asOf: string,
  batches: ReadonlyMap<string, string>
): readonly MarketCalendarSource[] {
  // 「读到了、这一类没有行」也要给观测时刻：契约只允许 `unavailable` 的观测时刻为空，
  // 其余状态必须是有效时刻——填 `asOf` 是诚实的（这一刻我们读过，确实没有这一类）。
  const observed = events.map((event) => event.sourceObservedAt).sort().at(-1) ?? asOf
  return marketCalendarPublicPolicy.kinds.map((kind) => {
    const ofKind = events.filter((event) => event.eventType === kind)
    const liveness = kindLiveness(ofKind, asOf, batches)
    return {
      eventType: kind,
      status: ofKind.length === 0 ? 'success-empty' : 'success',
      sourceObservedAt: ofKind.map((event) => event.sourceObservedAt).sort().at(-1) ?? observed,
      ...(liveness === undefined ? {} : {
        ...(liveness.lastBatchAt === null ? {} : { lastBatchAt: liveness.lastBatchAt }),
        collectorSilent: liveness.silent
      })
    } as MarketCalendarSource
  })
}

/**
 * 这一类事件背后的出数状态。
 *
 * 一个 kind 背后可能有多个 feed（并存期间 Narwhal 与 0xrouter 都写）：**只要还有一个在出数，
 * 这一类就不是「已停止出数」**——读者看到的数据仍然在被刷新。所以「停」取交集，「最后批次」取最新。
 * 一个 feed 都查不出来时返回 `undefined`：不判，比编一个更诚实。
 */
function kindLiveness(
  events: readonly MarketCalendarEvent[], asOf: string, batches: ReadonlyMap<string, string>
): CalendarFeedLiveness | undefined {
  const feeds = [...new Set(events.map((event) => event.sourceFeedId).filter((feedId): feedId is string => feedId !== undefined))]
    .map((feedId) => calendarFeedRegistry[feedId as keyof typeof calendarFeedRegistry])
    .filter((feed): feed is NonNullable<typeof feed> => feed !== undefined)
  if (feeds.length === 0) return undefined
  const states = feeds.map((feed) => feedLiveness({ feedId: feed.feedId, providerId: feed.providerId, batches, asOf }))
  const lastBatchAt = states.map((state) => state.lastBatchAt).filter((at): at is string => at !== null).sort().at(-1) ?? null
  return { feedId: feeds[0]!.feedId, lastBatchAt, silent: states.every((state) => state.silent) }
}

/**
 * 库里最早一天有数据的日期（`YYYY-MM-DD`）；一条都没有就是 `null`。
 *
 * 这是**唯一**的起点来源：界面不写死日期，也不按「第一个月」去猜——那样换一次数据范围就要改两处。
 */
export function readDataStartDate(database: DatabaseSync): string | null {
  try {
    const row = database.prepare('select min(scheduled_date) as day from mi_calendar_releases').get() as
      { day: string | null } | undefined
    return row?.day ?? null
  } catch { return null }
}
