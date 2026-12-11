import type { DatabaseSync } from 'node:sqlite'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  MACRO_ECONOMIC_CALENDAR_IPC_METHODS, calendarBackfillItems, type CalendarBackfillIdentity,
  type CalendarBackfillItem
} from '../../../../contracts/macro/economicCalendarQueryContracts'
import {
  calendarBackfillDayStateOf, calendarBackfillStateOf, requestCalendarBackfill, requestTodayBackfill
} from '../marketCalendarManualBackfill'
import type { MacroCalendarInterpretationService } from '../macroCalendarEventInterpretationService'
import type { MacroCalendarProviderSettingsService } from '../macroCalendarProviderSettingsService'
import type { MarketCalendarPage } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { createMacroEconomicCalendarQueryService, type MacroCalendarReleaseTimeOverrides } from '../macroEconomicCalendarQueryService'
import type { MacroCalendarReleaseTimeOverrideCache, MacroCalendarReleaseTimeOverrideStore } from '../macroCalendarReleaseTimeOverrideStore'
import type { MacroCalendarValueOverrideStore, MacroCalendarValueOverrides } from '../macroCalendarValueOverrideStore'
import type { MacroCalendarRepository } from '../macroCalendarRepository'
import type { ManualBlsIcsImportService } from '../bls-ics-manual/blsManualIcsImportService'
import type { BlsEmploymentMvpRefreshService } from '../bls-employment-refresh/blsEmploymentMvpRefreshService'
import type { BlsScheduleAndValuesSyncWorkflow } from '../bls-schedule-catch-up/blsScheduleAndLatestValuesSyncWorkflow'
import type { FedFomcManualRefreshService } from '../fed-statements/fedFomcManualRefreshService'
import { createMonthFallbackLogGate } from './monthFallbackLogGate'
import { marketCalendarPageShapeProblem } from '../../../../contracts/macro/marketCalendarPageShape'
import { isMarketCalendarFreshness, isMarketCalendarPage, isMarketCalendarQuery, isMarketCalendarRefreshNowResult,
  isMarketCalendarScope, isMarketCalendarRefreshResult, marketCalendarPublicPolicy } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { createMacroCalendarLinkedQueryService, type SafeMarketQuery } from '../macroCalendarLinkedQueryService'
import { withMonthLevelFields, type CalendarMonthLevelProviders } from '../macroCalendarMonthLevelProviders'
import { linkZeroXRouterEvent, zeroXRouterOfficialEventLinks } from '../0xrouter-calendar/zeroXRouterOfficialEventLinkRegistry'
import { createMacroCalendarWriteActions } from '../macroCalendarWriteActions'
import { listUnmappedCalendarObservationsForRendering } from '../rendering/marketCalendarUnmappedMonthRead'
import { readCalendarEventIndex } from '../rendering/marketCalendarEventIndexRead'
import { readCalendarMappingRules } from '../rendering/marketCalendarMappingRulesRead'
import { readEventSourceWrites } from '../rendering/marketCalendarEventSourceWritesRead'
import { readCalendarCodeTable } from '../rendering/marketCalendarCodeTableRead'
import { readCalendarEventList } from '../rendering/marketCalendarEventListRead'
import { readCalendarValueRevisions } from '../marketCalendarValueRevisionAudit'
import {
  isEmpty,
  isProviderInput,
  providerUnavailable,
  safeProviderPage,
  safeProviderSchedule
} from '../macroCalendarResultGuards'

const productId = 'market-intelligence'

/**
 * 入参里的界面语言。**只认 `zh` / `en`**，其余（没传、类型不对）一律回落 `zh`：
 * 这是显示口径，不是业务字段，多余的值不该让整条读数失败。
 */
function localeOf(payload: unknown): 'zh' | 'en' {
  const raw = (payload ?? {}) as { locale?: unknown }
  return raw.locale === 'en' ? 'en' : 'zh'
}

/**
 * 回落日志的闸门：**同一个月的回落一分钟最多记一条**（Chief 2026-12-10）。
 * 2026-12-09 18:52 那次 8 分钟 6117 条把日志淹了，判据反而看不见；节奏由渲染循环决定，
 * 可读性不该跟着它走。挡的是日志，不是回落本身。
 */
let monthFallbackGate = createMonthFallbackLogGate()

/** 用例用：闸门是进程级状态，上一个用例记过的那一分钟会串到下一个。 */
export function resetMonthFallbackGateForTests(): void {
  monthFallbackGate = createMonthFallbackLogGate()
}

export function registerMacroEconomicCalendarIpc(
  register: ProductIpcRegistrar,
  repository: Pick<MacroCalendarRepository, 'listEffectiveMonthAsOf' | 'getEffectiveEventAsOf'>,
  manualBlsIcs: ManualBlsIcsImportService,
  providerSettings?: MacroCalendarProviderSettingsService,
  connection?: {
    testProviderConnection?: (providerId: unknown) => unknown
    /** The reader's own release times: the durable store, and the synchronous view queries read. */
    releaseTimeOverrides?: MacroCalendarReleaseTimeOverrideCache
    releaseTimeOverrideStore?: MacroCalendarReleaseTimeOverrideStore
    /** The reader's own consensus / actual numbers, wired the same way. */
    valueOverrides?: MacroCalendarValueOverrides
    valueOverrideStore?: MacroCalendarValueOverrideStore
    /**
     * **手动触发补采**（用户 2026-12-10）：读者按一下 = 把这一项放进自动那条队列。
     * 不给数据库就不注册这三个方法——界面拿不到一个必然失败的入口。
     */
    calendarBackfill?: Readonly<{ database: DatabaseSync; now: () => Date
      /** 小弟实体：派单当场建（事业部立刻看到这几条在干），跑完由 tick `settle`。 */
      members?: Pick<import('../oxDivisionMemberStore').OxDivisionMemberStore, 'ensureTask'>
      /** 手动派单才建的群（旁路；没接＝不建群，队列照旧）。 */
      requestGroup?: import('../calendarEvidenceGroupAttach').ManualEvidenceGroupPort
      /** 任务链写口（`calendar-evidence:<requestKey>`）。 */
      evidenceTask?: import('../../store/calendarEvidenceTaskRecord').EvidenceTaskRecorder
      log?: import('../calendarEvidenceGroupAttach').ManualBackfillLogFn }>
  },
  blsEmploymentRefresh?: BlsEmploymentMvpRefreshService,
  blsEmploymentSchedule?: BlsScheduleAndValuesSyncWorkflow,
  fedFomcRefresh?: FedFomcManualRefreshService,
  market?: SafeMarketQuery & { refresh: (input: unknown) => unknown; readCollectionFreshness?: () => Promise<unknown>
    refreshNow?: (input: unknown) => Promise<unknown> },
  /** 渲染专用只读口的数据库句柄（未映射月读 + 事件清单）。读口本身只在 `rendering/` 里。 */
  unmappedMonth?: { database: Parameters<typeof listUnmappedCalendarObservationsForRendering>[0] },
  /**
   * 事件解读（R36 #34 第二半）。未注入＝两个方法不注册：解读是可选能力，
   * 没有模型服务时整条日历仍然可用，只是没有那一段。
   */
  interpretation?: MacroCalendarInterpretationService,
  /**
   * 月级字段的两个供应商（休市标记 + 到期规模）。**与标准月读是同一份**
   * （`wiring/calendarReadings.ts` 建一次，两边都从这里取）：渲染口这条路的页是按观测重建的，
   * 本身没有这两个字段——不补，月格就没有休市短词、也没有到期规模（真机 2026-11-26）。
   */
  monthLevel?: CalendarMonthLevelProviders,
  /**
   * **月格的数据源**（Chief 2026-11-30 定）：发布日历那屏读的必须是**标准表月读**，与日列表同一份。
   * 以前这里走的是观测那条（market / linkedMarket），于是标准表里的规则日程（四巫日、季度调整）
   * 在月格一条都看不到，FOMC 那行的码也拼不出来。注入它就是切源：形状仍是 `MarketCalendarEvent`，
   * 渲染层一个字不用改；不注入＝保持旧行为（留给测试与回滚）。
   */
  standardMonth?: Readonly<{ queryMonth: (payload: unknown) => MarketCalendarPage }>,
  /** 主进程日志：标准月读回落时记一条（只记结构，不记任何事件内容与值）。 */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void,
  /**
   * 手动触发丑牛播报（用户 2026-12-04）。未注入＝这个方法不注册：能力没接线时界面也拿不到
   * 一个必然失败的入口（与「0 条通道不摆按钮」同一条规矩）。
   */
  pushUpcomingToPhone?: () => Promise<unknown>
): void {
  const releaseTimeOverrides = connection?.releaseTimeOverrides
  const valueOverrides = connection?.valueOverrides
  // Seed the synchronous view before the first query; until it lands, a row falls back to its
  // published time or its convention, which is the correct answer for "not yet known to be edited".
  // The reader's numbers seed the same way: before they are known, the source's value is the answer.
  void releaseTimeOverrides?.refresh()
  void valueOverrides?.refresh()
  // 读者自己填的数**不进官方视图**（那是官方发布值），只在市场观测投影里生效。
  const service = createMacroEconomicCalendarQueryService({
    repository, ...(releaseTimeOverrides === undefined ? {} : { releaseTimeOverrides })
  })
  const linkedMarket = market ? createMacroCalendarLinkedQueryService({ official: service, market,
    /**
     * 到期这一族（只落标准表、观测页里没有）由**同一份**供应商并进事件流：
     * 并进聚合后的那一遍才只有一份，出口逐页并会每页各来一条（读侧按 eventKey 去重，重复即整页非法）。
     */
    ...(monthLevel?.venueEvents === undefined ? {} : {
      venue: Object.freeze({
        events: monthLevel.venueEvents,
        // 「问哪几天」与标准月页同一个函数（事件日 ∪ 表里这个月有行的天）：日/周档不写事件表，
        // 只按事件行问就永远问不到它们。
        daysForMonth: monthLevel.optionsExpiryDays,
        optionsExpiry: monthLevel.optionsExpiry
      })
    }),
    link: (official, marketEvent, evidence) => {
      if (!evidence || typeof evidence !== 'object') return undefined
      const source = evidence as Record<string, unknown>
      const admitted = zeroXRouterOfficialEventLinks.find(link => link.sourceEventId === source.sourceEventId && link.evidenceHash === source.evidenceHash && link.locale === source.locale)
      if (!admitted || !admitted.providerScheduledAt) return undefined
      return linkZeroXRouterEvent({ eventKey: official.eventKey, releaseGroupKey: official.releaseGroupKey,
        eventFamily: official.eventFamily, periodKey: official.periodKey, countryCode: official.countryCode,
        scheduledDate: official.scheduledDate, scheduledAt: official.scheduledAt, unit: official.actual?.unit,
        actual: official.actual, previous: official.previous, publishedAt: official.publishedAt },
      { providerId: String(source.providerId), descriptorId: String(source.descriptorId), locale: String(source.locale) as 'zh' | 'en',
        sourceEventId: String(source.sourceEventId), eventKey: marketEvent.eventKey, indicatorId: admitted.indicatorId,
        countryCode: marketEvent.countryCode, periodKey: admitted.periodKey, unit: admitted.unit,
        scheduledDate: admitted.providerScheduledAt?.slice(0, 10),
        scheduledAt: marketEvent.scheduledAt, sourceObservedAt: marketEvent.sourceObservedAt, consensus: marketEvent.consensus,
        providerPrevious: marketEvent.providerPrevious, providerActual: marketEvent.providerActual }, zeroXRouterOfficialEventLinks,
      String(source.locale) as 'zh' | 'en') ? {
        officialEventKey: official.eventKey, officialPeriodKey: official.periodKey, officialScheduledDate: official.scheduledDate,
        officialScheduledAt: official.scheduledAt ?? null, officialDetectedAt: official.detectedAt,
        timeDisplaySource: official.scheduledAt ? 'official-scheduled' : 'provider-scheduled', displayScheduledAt: official.scheduledAt ?? marketEvent.scheduledAt,
        officialActual: official.actual ? { displayValue: official.actual.displayValue } : null,
        officialPrevious: official.previous ? { displayValue: official.previous.displayValue } : null
      } : undefined
    } }) : undefined
  // Every calendar write, on the agent surface and on this IPC surface, comes from one factory.
  const actions = createMacroCalendarWriteActions({
    manualBlsIcs,
    providerSettings,
    connection,
    blsEmploymentRefresh,
    blsEmploymentSchedule,
    fedFomcRefresh
  })
  register(productId, marketCalendarPublicPolicy.methods.query, async payload => {
    try {
      if (standardMonth !== undefined) {
        /**
         * **标准读优先、失败自动回落旧源**（Chief 2026-11-30）：真机那次「暂时读不到」的原因至今
         * 没被复现出来，于是不再赌——标准页只要没拿到合法结果就回落到观测那条，读着旧数据也好过
         * 整页空着；原因是 `unavailable` / `invalid-page` / `threw` 三档，记一条日志给主进程。
         * 只记结构：`month`、`reason`、`failureCode`、`standardState`，**不记任何事件内容与值**。
         */
        let reason: 'unavailable' | 'invalid-page' | 'threw' = 'unavailable'
        let failureCode: string | undefined
        let standardState: string | undefined
        let mismatch: 'month' | 'locale' | 'asOf' | 'shape' | undefined
        let payloadMonth: string | undefined
        let payloadLocale: string | undefined
        let pageLocale: string | undefined
        /** 标准读的产物：诊断要在 `try` 之外用它，所以提到外面（曾经写在里面，运行期 ReferenceError）。 */
        let standardPage: unknown
        try {
          const standard = await standardMonth.queryMonth(payload)
          standardPage = standard
          standardState = (standard as { state?: string }).state
          /**
           * **`state !== 'available'` 必须单独判**：出口校验 `isMarketCalendarPage` 对
           * `state:'unavailable'` 的页是**合法**的（它自己也认那种页），所以只看校验就会把一张
           * 读不到的页当成功返回，回落永远不触发——这条是让回落真正生效的关键。
           */
          if (standardState !== 'available') {
            reason = 'unavailable'
            failureCode = (standard as { failureCode?: string }).failureCode
          } else if (!isMarketCalendarQuery(payload) || !isMarketCalendarPage(standard, payload)) {
            reason = 'invalid-page'
            failureCode = (standard as { failureCode?: string }).failureCode
            /**
             * **页与请求哪一个字段不匹配**（只记结构，不记内容）：`月页 available 却整页判非法`
             * 已经排除了读不到与抛错，剩下就是这一组硬比较或形状。记下 name 与两边的写法，
             * 下一次日志直接指到那一条，不用再让用户重启猜。
             */
            const page = standard as { month?: unknown; locale?: unknown; asOf?: unknown }
            const request = payload as { month?: unknown; locale?: unknown; asOf?: unknown }
            mismatch = page.month !== request.month ? 'month'
              : page.locale !== request.locale ? 'locale'
                : page.asOf !== request.asOf ? 'asOf' : 'shape'
            payloadMonth = typeof request.month === 'string' ? request.month : undefined
            payloadLocale = typeof request.locale === 'string' ? request.locale : undefined
            pageLocale = typeof page.locale === 'string' ? page.locale : undefined
          } else return standard
        } catch {
          reason = 'threw'
        }
        /**
         * **shape 失败要点名是哪一条**（Chief 2026-12-10）：诊断只给判据名，不放事件内容；
         * 放行与拦截仍只有 `isMarketCalendarPage` 一处。
         */
        const shapeFail = mismatch === 'shape' ? marketCalendarPageShapeProblem(standardPage, payload) : undefined
        const gate = monthFallbackGate.admit(typeof (payload as { month?: unknown }).month === 'string'
          ? String((payload as { month?: unknown }).month) : 'unknown')
        if (gate.log) log?.('warn', 'macro-calendar.month-read-fallback', {
          month: (payload as { month?: unknown }).month, reason,
          ...(failureCode === undefined ? {} : { failureCode }),
          ...(standardState === undefined ? {} : { standardState }),
          ...(mismatch === undefined ? {} : { mismatch }),
          ...(payloadMonth === undefined ? {} : { payloadMonth }),
          ...(payloadLocale === undefined ? {} : { payloadLocale }),
          ...(pageLocale === undefined ? {} : { pageLocale }),
          ...(shapeFail === undefined ? {} : { shapeFail }),
          // 这一分钟内被闸门挡掉的条数：为 0 时不写（常态是每分钟一条）。
          ...(gate.suppressed === 0 ? {} : { suppressed: gate.suppressed })
        })
      }
      if (isMarketCalendarQuery(payload) && market) {
        const value = await (linkedMarket?.queryMonth(payload) ?? market.queryMonth(payload))
        // 补完再校验：`isMarketCalendarPage` 是出口的唯一判据，**不许在校验之后改形状**。
        const merged = monthLevel === undefined ? value : withMonthLevelFields(value, monthLevel)
        if (isMarketCalendarPage(merged, payload)) return merged
      }
    } catch {}
    return { state: 'unavailable', failureCode: 'query-unavailable' }
  })
  /**
   * **未映射观测的月读**（渲染专用，用户 2026-11-16）：只读、无副作用。
   * 「读不到」用 `state: 'unavailable'` 表达——**不许用空数组**，那会让读者把「没读到」当成「没有」。
   */
  register(productId, marketCalendarPublicPolicy.methods.queryUnmappedMonth, async payload => {
    try {
      const month = (payload as { month?: unknown } | undefined)?.month
      if (typeof month !== 'string' || month === '' || unmappedMonth === undefined) {
        return { state: 'unavailable', reasonCode: 'query-unavailable' }
      }
      const read = listUnmappedCalendarObservationsForRendering(unmappedMonth.database, { month })
      return { state: 'available', items: read.entries, undated: read.undated, superseded: read.superseded }
    } catch {
      return { state: 'unavailable', reasonCode: 'query-unavailable' }
    }
  })
  /**
   * **事件清单**（渲染专用，用户 2026-11-16）：一行一个事件身份，按「最近一次发布」倒序分页。
   * 空数组只表示「没有匹配」；读不到给 `unavailable`——两者不许混。
   */
  register(productId, marketCalendarPublicPolicy.methods.queryEvents, async payload => {
    try {
      if (unmappedMonth === undefined) return { state: 'unavailable', reasonCode: 'query-unavailable' }
      const query = (payload ?? {}) as { cursor?: unknown; pageSize?: unknown; nameQuery?: unknown; countryCode?: unknown }
      const read = readCalendarEventIndex(unmappedMonth.database, {
        today: new Date().toISOString().slice(0, 10),
        ...(typeof query.cursor === 'string' ? { cursor: query.cursor } : {}),
        ...(typeof query.pageSize === 'number' ? { pageSize: query.pageSize } : {}),
        ...(typeof query.nameQuery === 'string' ? { nameQuery: query.nameQuery } : {}),
        ...(typeof query.countryCode === 'string' ? { countryCode: query.countryCode } : {})
      })
      return read
    } catch {
      return { state: 'unavailable', reasonCode: 'query-unavailable' }
    }
  })
  /** **映射规则表**（只读、渲染专用）：已映射 85 条 + 未映射 id（按行数排序）+ 三个计数。 */
  register(productId, marketCalendarPublicPolicy.methods.queryMappingRules, async payload => {
    if (unmappedMonth === undefined) return { state: 'unavailable', reasonCode: 'query-unavailable' }
    // 语言由渲染层传（缺省 `zh`，向后兼容）：未映射那列的国家名与码表同一口径。
    return readCalendarMappingRules(unmappedMonth.database, localeOf(payload))
  })
  /**
   * **事件清单**（只读、渲染专用）：弹框「事件」页签用——一场事件一行，**不参与映射**。
   * 与经济指标分开两个读口：事件没有统计期，混在一起会让「缺统计期」这个诊断失去意义。
   */
  register(productId, marketCalendarPublicPolicy.methods.queryEventList, async () => {
    if (unmappedMonth === undefined) return { state: 'unavailable', reasonCode: 'query-unavailable' }
    return readCalendarEventList(unmappedMonth.database)
  })
  /** **标准码表整表**（只读、渲染专用）：弹框「码表」页签用，244 行一次下发。 */
  register(productId, marketCalendarPublicPolicy.methods.queryCodeTable, async payload => {
    if (unmappedMonth === undefined) return { state: 'unavailable', reasonCode: 'query-unavailable' }
    // 英文下 Country 列给两位代码（全名在 `countryNameFull`）；不传就是中文，老载荷行为不变。
    return readCalendarCodeTable(unmappedMonth.database, localeOf(payload))
  })
  /**
   * **按事件身份取各来源的写入/观测**（只读、渲染专用）：入参必须有期次。
   * 少了期次就返回输入非法，而不是「返回这个指标所有月份」——那会把几十期混成一块。
   */
  register(productId, marketCalendarPublicPolicy.methods.queryEventSourceWrites, async payload => {
    if (unmappedMonth === undefined) return { state: 'unavailable', reasonCode: 'query-unavailable' }
    const input = (payload ?? {}) as { metricKey?: unknown; scheduledDate?: unknown }
    try {
      return readEventSourceWrites(unmappedMonth.database, {
        metricKey: input.metricKey,
        scheduledDate: input.scheduledDate
      })
    } catch {
      return { state: 'unavailable', reasonCode: 'query-unavailable' }
    }
  })
  /**
   * **数值修订审计**（只读、渲染专用）：详情里的并列行。四元组缺一个就返回输入非法——
   * 拿不完整身份去查，会拿到「可能是另一行」的记录，比不显示更糟。
   */
  register(productId, marketCalendarPublicPolicy.methods.queryValueRevisions, async payload => {
    if (unmappedMonth === undefined) return { state: 'unavailable', reasonCode: 'query-unavailable' }
    const input = (payload ?? {}) as { countryCode?: unknown; metricKey?: unknown; periodKey?: unknown
      firstScheduledDate?: unknown }
    if (typeof input.countryCode !== 'string' || input.countryCode === ''
      || typeof input.metricKey !== 'string' || input.metricKey === ''
      || typeof input.periodKey !== 'string' || input.periodKey === ''
      || typeof input.firstScheduledDate !== 'string' || input.firstScheduledDate === '') {
      return { state: 'unavailable', reasonCode: 'query-input-invalid' }
    }
    return readCalendarValueRevisions(unmappedMonth.database, {
      countryCode: input.countryCode, metricKey: input.metricKey,
      periodKey: input.periodKey, firstScheduledDate: input.firstScheduledDate
    })
  })
  // One read method, no payload: the caller asks "how old is the calendar", never "how old
  // is this source in this month". A read that fails answers `unavailable`, never "nothing".
  register(productId, marketCalendarPublicPolicy.methods.getCollectionFreshness, async () => {
    try {
      const value = await market?.readCollectionFreshness?.()
      if (isMarketCalendarFreshness(value)) return value
    } catch {}
    return { state: 'unavailable', failureCode: 'query-unavailable' }
  })
  // The briefing's bounded catch-up. One budget for the three feeds; the handler never
  // retries and never widens the set — the runtime decides both.
  register(productId, marketCalendarPublicPolicy.methods.refreshNow, async payload => {
    try {
      const value = await market?.refreshNow?.(payload)
      if (isMarketCalendarRefreshNowResult(value)) return value
    } catch {}
    return { state: 'failed', failureCode: 'readiness-unavailable' }
  })
  register(productId, marketCalendarPublicPolicy.methods.refresh, async payload => {
    try {
      if (isMarketCalendarScope(payload) && market) {
        const value = await market.refresh(payload)
        if (isMarketCalendarRefreshResult(value)) return value
      }
    } catch {}
    return { state: 'unavailable', failureCode: 'readiness-unavailable', sources: [] }
  })
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.queryMonth, async (payload) => service.queryMonth(payload))
  // 手动触发丑牛播报：未注入就不注册（能力没接线时不摆一个必然失败的入口）。
  if (pushUpcomingToPhone !== undefined) {
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.pushUpcomingToPhone, async () => pushUpcomingToPhone())
  }
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getEventDetail, async (payload) => service.getEventDetail(payload))
  /** 解读：读只读、不触发生成；request 才是唯一会花模型调用的入口，档门控在服务侧。 */
  if (interpretation) {
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readEventInterpretation, async (payload) => {
      const input = interpretationInputOf(payload)
      if (!input) return { state: 'absent' as const }
      try { return interpretation.read(input) } catch { return { state: 'failed' as const, failureCode: 'provider-error' } }
    })
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestEventInterpretation, async (payload) => {
      const input = interpretationInputOf(payload)
      if (!input) return { state: 'absent' as const }
      try { return await interpretation.request(input) } catch { return { state: 'failed' as const, failureCode: 'provider-error' } }
    })
  }
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setReleaseTime, async (payload) => actions.setReleaseTime(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearReleaseTime, async (payload) => actions.clearReleaseTime(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setManualValue, async (payload) => actions.setManualValue(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearManualValue, async (payload) => actions.clearManualValue(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs, async (payload) => actions.previewManualIcs(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs, async (payload) => actions.importManualIcs(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshBlsEmploymentRelease, async (payload) => actions.refreshBlsEmployment(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshFedFomcDecision, async (payload) => actions.refreshFedFomc(payload))
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.syncBlsEmploymentSchedule, async (payload) => actions.syncBlsSchedule(payload))
  if (providerSettings) {
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderPageState, async (payload) => { try { return isEmpty(payload) ? safeProviderPage(() => providerSettings.getPageState()) : providerUnavailable() } catch { return providerUnavailable() } })
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile, async (payload) => actions.saveProviderProfile(payload))
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow, async (payload) => actions.runProviderNow(payload))
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderHealth, async (payload) => { try { return isProviderInput(payload) ? safeProviderPage(() => providerSettings.getProviderHealth(payload.providerId)) : providerUnavailable() } catch { return providerUnavailable() } })
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderSchedule, async (payload) => { try { return isProviderInput(payload) ? safeProviderSchedule(() => providerSettings.getProviderSchedule(payload.providerId), payload.providerId) : providerUnavailable() } catch { return providerUnavailable() } })
  }
  register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection, async (payload) => actions.testProviderConnection(payload))
  /**
   * 手动补采三件（用户 2026-12-10）：**同一个队列、同一个写入口**，这里只是把到点提到「现在」。
   * 入参只认身份三段（页面那个每批轮换的 eventKey 存不住队列身份）；形状不对就回不可用，
   * 不拿一个「已派 0 条」冒充成功。
   */
  const backfill = connection?.calendarBackfill
  if (backfill !== undefined) {
    const identityOf = (payload: unknown): CalendarBackfillIdentity | undefined => {
      const raw = (payload ?? {}) as { identity?: unknown }
      const identity = raw.identity as Record<string, unknown> | undefined
      if (identity === undefined || identity === null) return undefined
      const { countryCode, metricKey, periodKey } = identity
      if (typeof countryCode !== 'string' || countryCode === ''
        || typeof metricKey !== 'string' || metricKey === ''
        || typeof periodKey !== 'string' || periodKey === '') return undefined
      if ([countryCode, metricKey, periodKey].some((part) => part.includes('|'))) return undefined
      return Object.freeze({ countryCode, metricKey, periodKey })
    }
    const itemsOf = (payload: unknown): readonly CalendarBackfillItem[] | undefined => {
      const raw = (payload ?? {}) as { items?: unknown }
      if (!Array.isArray(raw.items)) return undefined
      const items = raw.items.filter((item): item is CalendarBackfillItem =>
        typeof item === 'string' && (calendarBackfillItems as readonly string[]).includes(item))
      return items.length === 0 ? undefined : Object.freeze(items)
    }
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestCalendarBackfill, async (payload) => {
      const identity = identityOf(payload)
      if (identity === undefined) return { state: 'unavailable', reasonCode: 'unknown-event', enqueued: 0 }
      const items = itemsOf(payload)
      try {
        return requestCalendarBackfill(backfill.database, {
          identity, now: backfill.now(), ...(items === undefined ? {} : { items }),
          ...(backfill.members === undefined ? {} : { members: backfill.members }),
          ...(backfill.requestGroup === undefined ? {} : { requestGroup: backfill.requestGroup }),
          ...(backfill.evidenceTask === undefined ? {} : { evidenceTask: backfill.evidenceTask }),
          ...(backfill.log === undefined ? {} : { log: backfill.log }),
          // 读者手填过时刻的行**不给时间那颗**：判据要读覆盖层，而它不在这一本库里。
          ...(releaseTimeOverrides === undefined ? {} : {
            readReleaseTime: (eventKey: string) => releaseTimeOverrides.get(eventKey) }) })
      } catch { return { state: 'unavailable', reasonCode: 'read-failed', enqueued: 0 } }
    })
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillState, async (payload) => {
      const identity = identityOf(payload)
      if (identity === undefined) return { state: 'unavailable', reasonCode: 'unknown-event' }
      try {
        return calendarBackfillStateOf(backfill.database, {
          identity, nowMs: backfill.now().getTime(),
          ...(releaseTimeOverrides === undefined ? {} : {
            readReleaseTime: (eventKey: string) => releaseTimeOverrides.get(eventKey) }) })
      } catch { return { state: 'unavailable', reasonCode: 'read-failed' } }
    })
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.readCalendarBackfillDayState, async (payload) => {
      const raw = (payload ?? {}) as { date?: unknown }
      // 只认 `YYYY-MM-DD`：界面那边可能递来一整天的时间串，收严在边界，不猜。
      if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) {
        return { state: 'unavailable', reasonCode: 'read-failed' }
      }
      try {
        return calendarBackfillDayStateOf(backfill.database, { date: raw.date, nowMs: backfill.now().getTime(),
          ...(releaseTimeOverrides === undefined ? {} : {
            readReleaseTime: (eventKey: string) => releaseTimeOverrides.get(eventKey) }) })
      } catch { return { state: 'unavailable', reasonCode: 'read-failed' } }
    })
    register(productId, MACRO_ECONOMIC_CALENDAR_IPC_METHODS.requestTodayBackfill, async () => {
      try {
        return requestTodayBackfill(backfill.database, { now: backfill.now(),
          ...(backfill.members === undefined ? {} : { members: backfill.members }),
          ...(backfill.requestGroup === undefined ? {} : { requestGroup: backfill.requestGroup }),
          ...(backfill.evidenceTask === undefined ? {} : { evidenceTask: backfill.evidenceTask }),
          ...(backfill.log === undefined ? {} : { log: backfill.log }) })
      } catch { return { state: 'unavailable', reasonCode: 'read-failed' } }
    })
  }
}

/** 解读入参只有两个字段：事件身份与界面语言；别的形状一律当作「没有请求」。 */
function interpretationInputOf(payload: unknown): { eventKey: string; locale: 'zh-CN' | 'en-US' } | undefined {
  const value = payload as { eventKey?: unknown; locale?: unknown } | undefined
  if (value === undefined || typeof value.eventKey !== 'string' || value.eventKey.length === 0) return undefined
  return { eventKey: value.eventKey, locale: value.locale === 'en-US' ? 'en-US' : 'zh-CN' }
}
