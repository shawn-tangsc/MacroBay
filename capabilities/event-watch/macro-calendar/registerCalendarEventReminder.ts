
import type { JobRuntime } from '@platform/jobs'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type { MarketCalendarPage, MarketCalendarQuery } from '../contracts/marketCalendarQueryContracts'
import { DEFAULT_CALENDAR_LANDED_COUNTRIES, type CalendarLandedCountrySelection } from '../contracts/calendarLandedCountries'
import { DEFAULT_CALENDAR_REMINDER_SETTINGS, type CalendarReminderSettings } from '../contracts/calendarEventReminder'
import { eventInstantKindOf } from './calendarEventImportance'
import type { CalendarEventReminderRunResult } from './calendarEventReminderJob'
import { tierOfMetricKey } from './marketCalendarReleaseGroups'
import { officialSourceStateFor } from './rendering/marketCalendarMappingRulesRead'
import type { DatabaseSync } from 'node:sqlite'
import { loadUsEquityTradingDayClosures } from './narwhal-holidays/calendarDayNotesStore'
import { marketStructureSchedule, marketStructureDayRules } from './marketStructureSchedule'
import type { CalendarDayTypeItem, CalendarDayTypeLabel, CalendarDayTypeSources } from './calendarDayTypeBroadcast'
import type { CalendarBroadcastLogWrite } from './calendarBroadcastLog'
import { registerCalendarEventReminderJob } from './calendarEventReminderJob'
import type { CalendarBroadcastEvent as CalendarReminderEvent } from './calendarReleaseBroadcast'
import type { CalendarReminderSettingsStore } from './calendarEventReminderSettingsStore'

/**
 * 「日历事件开始前」提醒的装配（技术方案 §3）。
 *
 * 从 `bootstrap.ts` 抽出来，只为让那份文件的体积基线不再增长——接线本身没有变：
 * 一条开关一个 definition，注册时读一次设置（开着就排上，这就是「重启自行重建」）。
 */
/** 「事件发生后也告诉我」那一行的读取器：缺省＝只推出乎意料的、只推「高」（与从前一致）。 */
export function landedFilterReader(
  settings: CalendarReminderSettingsStore
): () => Readonly<{
  includeMatched: boolean
  importance: readonly ('high' | 'medium' | 'low')[]
  landedCountries: CalendarLandedCountrySelection
}> {
  return () => {
    const current = settings.readWithStatus()
    // 读不到按默认「只美国」处理：与「缺键 = 可读 + 默认」同一条规矩，也不放大推送量。
    if (current.state === 'unreadable') {
      return {
        includeMatched: false,
        importance: DEFAULT_CALENDAR_REMINDER_SETTINGS.importance,
        landedCountries: DEFAULT_CALENDAR_LANDED_COUNTRIES
      }
    }
    return {
      includeMatched: current.settings.landedFilter === 'also-matched',
      importance: current.settings.importance,
      landedCountries: current.settings.landedCountries
    }
  }
}

export type CalendarEventReminderWiringDeps = Readonly<{
  database?: DatabaseSync
  isHolidaySourceEnabled?: () => boolean
  readOptionExpiryDayList?: (day: string) => Readonly<{ state: 'listed'; label: CalendarDayTypeLabel } | { state: 'not-listed' } | { state: 'unavailable'; reason: string }>
}>

export type CalendarReminderEventRead =
  | Readonly<{ state: 'available'; events: readonly CalendarReminderEvent[] }>
  | Readonly<{ state: 'unavailable'; reason: 'calendar-unreadable' }>

export type CalendarEventReminderWiring = Readonly<{
  read: () => CalendarReminderSettings
  write: (patch: Readonly<Partial<CalendarReminderSettings>>) => CalendarReminderSettings
  /** 读不到与"没存上"各自成结果：设置页据此区分，不许拿默认值冒充"读到了"。 */
  readWithStatus: CalendarReminderSettingsStore['readWithStatus']
  writeWithStatus: CalendarReminderSettingsStore['writeWithStatus']
  applySchedule: (enabled: boolean) => void
  /**
   * 提醒作业实际使用的那一份事件读取（当前月 + 下月、身份 `observationKey ?? eventKey`）。
   *
   * **就是交给作业的同一个函数，原样暴露**，供「通知测试」选样例：测试样例必须与真实提醒同源，
   * 在这里另写一份读取会让按钮演示一条读者不会收到的链。只读，不改作业的既有接线与行为。
   */
  /**
   * 提醒/播报读的那批事件。**读不到与「确实没有」必须是两个结果**：
   * 月份读失败被当成空数组，会让「读不到」在界面上变成「接下来 24 小时没有要关注的发布」。
   */
  readEvents: () => CalendarReminderEventRead
  /**
   * 手动跑**一拍**播报（用户 2026-12-15：殿上「播报」那颗测试按钮）。
   *
   * 与 5 分钟那一拍**同一个函数**（`job.runOnce`）：四档窗口、去重键、单飞全都不变，
   * 手动只是「现在就看一眼有没有该播的」。返回值就是那一刻的运行结果（提交了几条）。
   */
  runNow: () => Promise<CalendarEventReminderRunResult>
}>

export function registerCalendarEventReminder(input: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
  /** 配置存储由装配处创建并共享（「发生后」那一行也读它），不在这里再建一份。 */
  settings: CalendarReminderSettingsStore
  queryMonth: (query: MarketCalendarQuery) => MarketCalendarPage
  submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome | unknown>
  timeZone: () => string
  now?: () => string
  /**
   * 日期类播报（市场结构日 / 休市 / 期权到期）的三份事实从这里读。**装配处必须给**：
   * 不给就等于这一路「读不到」——作业按「读不到不发并记具名原因」处理，绝不会写成「明天没有」。
   */
  database?: DatabaseSync
  /** 休市源开关：关掉时那份表按「不可用」处理（沿用既有 `sourceEnabled` 语义）。 */
  isHolidaySourceEnabled?: () => boolean
  /**
   * 期权到期**当日列表**（不是月格那道门槛）：有这一天就给标签，没有就 `{state:'not-listed'}`；
   * 读不到（含尚未接线）返回 `{state:'unavailable'}`——绝不当作「这天没有到期」。
   * 由组合根注入：那份库与「这一轮」的口径归期权线，播报侧不重算。
   */
  readOptionExpiryDayList?: (day: string) => Readonly<{ state: 'listed'; label: CalendarDayTypeLabel } | { state: 'not-listed' } | { state: 'unavailable'; reason: string }>
  /**
   * 播报记录一行（用户 2026-12-09「记录先修」）：成了 `delivered`、没成 `failed` 带失败码；
   * 不传＝这一版不记。形状只有 `CalendarBroadcastLogWrite` 一处，别再在这里内联一份。
   */
  recordBroadcast?: (row: CalendarBroadcastLogWrite) => void
  /** 这一批记过没有（`auto:<dedupeKey>` 前缀）：单档错过补行前先问，已发过的不再补「错过」。 */
  hasBroadcastRecorded?: (idPrefix: string) => boolean
  /** 按（事件键, 语言）取已出稿的解读正文（用户 2026-12-11）：不传＝这一路没接，不带解读也不写占位。 */
  interpretationTextOf?: (eventKey: string, language: 'zh-CN' | 'en-US') => string | undefined
  /**
   * **发布到点那一刻的一次回调**（用户 2026-12-15）：解读的自动触发挂在这条链上，不挂通用值写入口。
   * 只在「这一拍确实有刚到的发布」时被调用；不传＝没有这条链，播报照跑。
   */
  onReleaseLanded?: (eventKeys: readonly string[]) => void
}>): CalendarEventReminderWiring {
  const now = input.now ?? (() => new Date().toISOString())
  const settings = input.settings

  /**
   * 只读当前月与下两个月：最远的播报档是**发布前 24 小时**，跨月那几小时靠多读一个月兜住。
   *
   * **身份用 `observationKey`（稳定）而不是 `eventKey`**：后者是每批采集的 HMAC，拿它做去重键
   * 会让同一条事件每一轮都变成「新事件」——同一件事被反复提醒，而且不报错。
   *
   * 提到这里只为一件事：让 `readEvents` 能原样交给调用方（见 `CalendarEventReminderWiring`），
   * 作业与测试样例因此读的是**同一个函数**，不是两份会各自漂移的实现。
   */
  const readEvents = (): CalendarReminderEventRead => {
    const at = new Date(now())
    const months = [at, new Date(at.getFullYear(), at.getMonth() + 1, 1)]
    const asOf = at.toISOString()
    /**
     * **翻完这个月的每一页**（2026-12-04 查实：月读一次最多 100 条，非农在第 2 页）。
     * 只读第一页会让「今天要发的那场」压根不在这批里——自动四档与手动触发同时静默不响。
     * 上限 20 页（2000 条）只为防止游标不收敛；超过就按读不到处理，不静默截断。
     */
    const events: MarketCalendarEvent[] = []
    for (const month of months) {
      const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`
      let cursor: string | undefined
      let pages = 0
      do {
        const page = input.queryMonth({
          month: monthKey, locale: 'zh', asOf,
          ...(cursor === undefined ? {} : { cursor })
        } as never)
        // 任意一页读不到就整批算读不到：**不许把「读不到」当成「没有」**。
        if (page.state !== 'available') return { state: 'unavailable', reason: 'calendar-unreadable' }
        events.push(...page.events)
        cursor = (page as { nextCursor?: string }).nextCursor
        pages += 1
        if (pages >= 20 && cursor !== undefined) return { state: 'unavailable', reason: 'calendar-unreadable' }
      } while (cursor !== undefined)
    }
    /**
     * **按对象逐条**（用户 2026-12-03）：一场发布里有几个对象就播几条，**不再合并成一条**。
     *
     * 每个对象带三样播报需要的东西：档位（一级/二级，没有指标码就没有）、国家名、
     * 以及**官网页**——官网页只有一处出处（码表的 `officialSource`），`verified` 才有；
     * `pending`（有码没核到地址）与 `none`（没有指标码）一律不带，也不写内部话。
     * 地址不在这里拼：`officialSourceStateFor` 是唯一解析入口。
     */
    const seen = new Set<string>()
    const broadcastEvents: CalendarReminderEvent[] = []
    for (const event of events) {
      const metricKey = event.eventNameKey
      const identity = `${event.observationKey ?? event.eventKey}`
      // 同一条对象可能被两个月的查询各带回一次：按稳定身份去重，别播两遍。
      if (seen.has(identity)) continue
      seen.add(identity)
      const tier = metricKey === undefined ? undefined : tierOfMetricKey(metricKey)
      const official = officialSourceStateFor(metricKey)
      broadcastEvents.push({
        eventKey: identity,
        ...(typeof event.eventKey === 'string' && event.eventKey !== '' ? { interpretationEventKey: event.eventKey } : {}),
        title: event.title,
        ...(event.countryName === undefined ? {} : { countryName: event.countryName }),
        scheduledAt: event.scheduledAt,
        ...(event.importance === undefined ? {} : { importance: event.importance }),
        ...(event.countryCode === null || event.countryCode === undefined
          ? {} : { countryCode: event.countryCode }),
        ...(tier === 1 || tier === 2 ? { tier } : {}),
        /**
         * 码要带给播报：决议类（FOMC 声明等）没有分级也没有 `importance`，档位判据靠它
         * （用户 2026-12-09）。码不上屏，只用于 `isDecisionEventMetricKey`。
         */
        ...(metricKey === undefined ? {} : { metricKey }),
        /**
         * 期次与机构预期（2026-12-11）：殿上播报行的 `{period}` 与「预期 X · 待公布」从这里来，
         * 与发布同一条事件、同一期次——不另取「最近一次能取到的预期」。
         */
        ...(event.periodKey === undefined ? {} : { periodKey: event.periodKey }),
        ...(event.consensus === null || event.consensus === undefined
          ? {} : { consensus: event.consensus.displayValue }),
        // 日期型事件不播（没有时刻可当锚）：判据在选择函数一处。
        ...(event.timePrecision === undefined ? {} : { timePrecision: event.timePrecision }),
        ...(official.kind === 'verified' ? { officialUrl: official.url } : {}),
        // 类型词（用户 2026-12-04）：三档闭集与日历页同一份，事件没有类型就不写这一节。
        ...(event.eventType === undefined ? {} : { category: event.eventType }),
        // 逐条的三态（播报里每条都要有官网，见 `CalendarBroadcastEvent.official`）。
        ...(official.kind === 'verified' ? { official: { kind: 'verified' as const, agency: official.agency, url: official.url } }
          : official.kind === 'pending' ? { official: { kind: 'pending' as const } }
            : {}),
        // 「发布」还是「结算」由事件族判（判据在 `calendarEventImportance`，不在这里再写一张表）。
        instantKind: eventInstantKindOf(event.eventNameKey ?? ''),
        /**
         * **值到没到**（2026-12-15）：解读的自动触发要等到实际值落库，才让「值晚到的场次」再看一眼。
         * 事实与解读候选同一个（`providerActual` 非空）；这里只搬一个布尔，不另判一次。
         */
        ...(event.providerActual === null || event.providerActual === undefined
          ? {} : { actualLanded: true })
      })
    }
    return { state: 'available', events: broadcastEvents }
  }

  const job = registerCalendarEventReminderJob(input.jobRuntime, {
    ...(input.hasBroadcastRecorded === undefined ? {} : { hasBroadcastRecorded: input.hasBroadcastRecorded }),
    readSettings: () => settings.readWithStatus(),
    readEvents,
    submit: input.submit as never,
    now,
    timeZone: input.timeZone,
    readDayTypeSources: createDayTypeSourceReader(input),
    ...(input.recordBroadcast === undefined ? {} : { recordBroadcast: input.recordBroadcast }),
    ...(input.interpretationTextOf === undefined ? {} : { interpretationTextOf: input.interpretationTextOf }),
    ...(input.onReleaseLanded === undefined ? {} : { onReleaseLanded: input.onReleaseLanded }),
    log: (line) => {
      console.log(JSON.stringify({ marker: 'MI_CALENDAR_REMINDER', ...line }))
    }
  })
  return {
    read: () => settings.read(),
    write: (patch) => settings.write(patch),
    readWithStatus: () => settings.readWithStatus(),
    writeWithStatus: (patch) => settings.writeWithStatus(patch),
    applySchedule: job.applySchedule,
    readEvents,
    runNow: job.runOnce
  }
}

/** 市场结构日的读者可见名字（中文按规则自己的人话名，英文同义）。 */
function structureLabel(ruleId: string): CalendarDayTypeLabel {
  const labels: Record<string, CalendarDayTypeLabel> = {
    'market.quad-witching': { 'zh-CN': '四巫日', 'en-US': 'Quad witching' },
    'market.index-rebalance': { 'zh-CN': '指数季度调整生效', 'en-US': 'Index rebalance effective' },
    'market.annual-reconstitution': { 'zh-CN': '指数年度重排', 'en-US': 'Annual index reconstitution' },
    'market.monthly-options-expiry': { 'zh-CN': '月度期权到期', 'en-US': 'Monthly options expiry' },
    'market.early-close': { 'zh-CN': '半日市', 'en-US': 'Early close' },
    'market.black-friday': { 'zh-CN': '黑色星期五', 'en-US': 'Black Friday' }
  }
  return labels[ruleId] ?? { 'zh-CN': ruleId, 'en-US': ruleId }
}

  /**
   * **日期类播报的三份事实**（用户 2026-12-03 23:3x）：市场结构日、休市、期权到期当日列表。
   *
   * 三份都读既有读口，播报侧不写第二份日期规则：
   * - 市场结构日 → `marketStructureSchedule`（同模块唯一一份算法），当天取 `days` 里等于这一天的那几条；
   * - 休市/半日市 → 交易日历的**事实表**（`loadUsEquityTradingDayClosures`），不是规则现算；
   * - 期权到期 → 组合根注入的当日列表；**未接线就是 unavailable**（不发 + 具名原因），
   *   不许因为「没接上」就当作「这天没有到期」。
   */
export function createDayTypeSourceReader(input: Readonly<{
  database?: DatabaseSync
  isHolidaySourceEnabled?: () => boolean
  readOptionExpiryDayList?: CalendarEventReminderWiringDeps['readOptionExpiryDayList']
}>): (day: string) => CalendarDayTypeSources {
  return (day: string): CalendarDayTypeSources => {
    const database = input.database
    if (database === undefined) return { day, closures: { state: 'unavailable', reason: 'database-missing' } }
    const year = Number(day.slice(0, 4))
    let closures: CalendarDayTypeSources['closures'] = { state: 'unavailable', reason: 'table-missing' }
    let closuresFact: ReturnType<typeof loadUsEquityTradingDayClosures> | undefined
    try {
      closuresFact = loadUsEquityTradingDayClosures(database, [year],
        input.isHolidaySourceEnabled === undefined ? {} : { sourceEnabled: input.isHolidaySourceEnabled() })
    } catch { closuresFact = undefined }
    if (closuresFact !== undefined) {
      const name = closuresFact.names?.get(day)
      closures = {
        state: 'available',
        closed: closuresFact.closed.has(day) ? { ...(name === undefined ? {} : { name }) } : null,
        earlyClose: closuresFact.earlyClose.has(day) ? { ...(name === undefined ? {} : { name }) } : null
      }
    }
    const structureDays: CalendarDayTypeItem[] = []
    try {
      const schedule = marketStructureSchedule({
        afterDay: day, months: 1,
        ...(closuresFact === undefined ? {} : { closures: closuresFact })
      })
      for (const entry of schedule.days) {
        if (entry.day !== day) continue
        const rule = marketStructureDayRules.find((candidate) => candidate.id === entry.ruleId)
        const label = rule === undefined ? { 'zh-CN': entry.ruleId, 'en-US': entry.ruleId } : structureLabel(rule.id)
        structureDays.push({ kind: 'market-structure', label })
      }
    } catch { /* 结构日算不出来：这一路就等于没有事实，下面按「无」处理；读不到与「没有」在这里由休市那条区分 */ }
    return {
      day,
      ...(structureDays.length === 0 ? {} : { marketStructure: structureDays }),
      closures,
      ...(input.readOptionExpiryDayList === undefined
        ? { optionExpiry: { state: 'unavailable' as const, reason: 'option-expiry-not-wired' } }
        : { optionExpiry: input.readOptionExpiryDayList(day) })
    }
  }
}
