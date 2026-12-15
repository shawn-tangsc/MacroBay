import { marketCalendarPublicPolicy } from './marketCalendarQueryContracts'

/** 重要性的三档：与市场日历共用一处定义，日历这边不另写一份。 */
export const macroEconomicCalendarImportance = marketCalendarPublicPolicy.importance
export type MacroEconomicCalendarImportance = typeof macroEconomicCalendarImportance[number]

export const MACRO_ECONOMIC_CALENDAR_IPC_METHODS = {
  queryMonth: 'intelligence.macro.economicCalendar.queryMonth',
  /** 手动触发丑牛播报：把「接下来 24 小时本来会播的那一批」发一条到手机（与自动播报同源）。 */
  pushUpcomingToPhone: 'intelligence.macro.economicCalendar.pushUpcomingToPhone',
  getEventDetail: 'intelligence.macro.economicCalendar.getEventDetail',
  previewManualBlsIcs: 'intelligence.macro.economicCalendar.previewManualBlsIcs',
  importManualBlsIcs: 'intelligence.macro.economicCalendar.importManualBlsIcs',
  getProviderPageState: 'intelligence.macro.economicCalendar.getProviderPageState',
  saveProviderProfile: 'intelligence.macro.economicCalendar.saveProviderProfile',
  testProviderConnection: 'intelligence.macro.economicCalendar.testProviderConnection',
  runProviderNow: 'intelligence.macro.economicCalendar.runProviderNow',
  getProviderHealth: 'intelligence.macro.economicCalendar.getProviderHealth',
  getProviderSchedule: 'intelligence.macro.economicCalendar.getProviderSchedule',
  refreshBlsEmploymentRelease: 'intelligence.macro.economicCalendar.refreshBlsEmploymentRelease',
  refreshFedFomcDecision: 'intelligence.macro.economicCalendar.refreshFedFomcDecision',
  syncBlsEmploymentSchedule: 'intelligence.macro.economicCalendar.syncBlsEmploymentSchedule',
  setReleaseTime: 'intelligence.macro.economicCalendar.setReleaseTime',
  clearReleaseTime: 'intelligence.macro.economicCalendar.clearReleaseTime',
  /** 读者自己填的「市场预期 / 公布值」：一次提交当前草稿，空串 = 这一侧不再有覆盖。 */
  setManualValue: 'intelligence.macro.economicCalendar.setManualValue',
  clearManualValue: 'intelligence.macro.economicCalendar.clearManualValue',
  /** 读已生成的解读（只读；不触发生成）。 */
  readEventInterpretation: 'intelligence.macro.economicCalendar.readEventInterpretation',
  /** 生成 / 重试一次解读。档门控在服务侧：低档与未分级一律 `not-applicable`，不花模型调用。 */
  requestEventInterpretation: 'intelligence.macro.economicCalendar.requestEventInterpretation',
  /**
   * 手动触发丑牛补采（用户 2026-12-10）：读者在详情里按一下，**进自动那条队列**、下一拍派出去。
   * 与自动同一个写入口与同一套校验；这里只是把到点时刻提到「现在」。
   */
  requestCalendarBackfill: 'intelligence.macro.economicCalendar.requestCalendarBackfill',
  /** 读那一行三个查询入口的现状（有没有入口、排队中/已补/没查到）：行尾三态只认它。 */
  readCalendarBackfillState: 'intelligence.macro.economicCalendar.readCalendarBackfillState',
  /** 日历页「丑牛事业部」标题行的「补今天缺的」：今天该补的一次性入队，回**实际入队条数**。 */
  requestTodayBackfill: 'intelligence.macro.economicCalendar.requestTodayBackfill',
  /** 「今天还有 N 条缺预期」那行的取数口（按天）：N 与点开后的列表共用同一份判据。 */
  readCalendarBackfillDayState: 'intelligence.macro.economicCalendar.readCalendarBackfillDayState'
} as const

/**
 * 手动补采的三项（键与队列一一对应）：发布时刻 / 市场预期 / 官网。
 * 顺序就是详情里三行的顺序，界面按这个顺序排，不另写一份。
 */
export const calendarBackfillItems = ['release-time', 'consensus', 'official-source'] as const
export type CalendarBackfillItem = typeof calendarBackfillItems[number]

/** 身份三段：与值回补、覆盖层同一套（页面那个每批轮换的 eventKey 存不住一条覆盖）。 */
export type CalendarBackfillIdentity = Readonly<{ countryCode: string; metricKey: string; periodKey: string }>

/**
 * 一项的现状。`available` 是**显示判据**（与入队判据同一处给出）：false 就不给那颗图标。
 * `state` 是行尾那三态：`idle`（还没查过）/ `queued` / `done`（带域名）/ `missed`。
 */
export type CalendarBackfillItemState = Readonly<{
  item: CalendarBackfillItem
  available: boolean
  state: 'idle' | 'queued' | 'done' | 'missed'
  domain?: string
  /** 已有盘口/数据商值时点预期那颗：结果句要说清「并列显示、不覆盖」。 */
  consensusKept?: boolean
  /**
   * 这一格**已经有值**吗（盘口/数据商/网上共识都算）：只有 `item === 'consensus'` 会带。
   * 「缺预期」＝`available && consensusPresent === false`——那行的 N 与列表行尾按钮都按这一个
   * 判据数，不许各判一次。
   */
  consensusPresent?: boolean
}>

/**
 * **一天里每个事件的补采入口与现状**（2026-12-10「今天还有 N 条缺预期」那行用）：N 与点开后的
 * 列表必须是**同一批**，所以两边都只认这一个读口——它在主进程里用同一处判据
 * （`manualBackfillItemsOf`）算，界面不自己再数一遍。
 */
export type CalendarBackfillDayInput = Readonly<{ date: string }>

export type CalendarBackfillDayStateResult =
  | Readonly<{ state: 'available'; events: readonly Readonly<{
      countryCode: string; metricKey: string; periodKey: string
      items: readonly CalendarBackfillItemState[] }>[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: 'read-failed' }>

export type CalendarBackfillStateResult =
  | Readonly<{ state: 'available'; items: readonly CalendarBackfillItemState[] }>
  /** 这一条在标准表里找不到行（日期型会期行之外的事件）：没有队列可进，如实说不。 */
  | Readonly<{ state: 'unavailable'; reasonCode: 'unknown-event' | 'read-failed' }>

export type RequestCalendarBackfillInput = Readonly<{
  identity: CalendarBackfillIdentity
  /** 不传＝现在该查的那几项全查（详情顶部「整条让丑牛查一遍」）。 */
  items?: readonly CalendarBackfillItem[]
}>

export type RequestCalendarBackfillResult = CalendarBackfillStateResult & Readonly<{ enqueued: number }>

export type RequestTodayBackfillResult =
  | Readonly<{ state: 'queued'; enqueued: number }>
  | Readonly<{ state: 'unavailable'; reasonCode: 'read-failed' }>

/** 解读的四种读者可见状态：有正文 / 该档不生成 / 生成过但失败了 / 还没有（这一份数据没生成过）。 */
export type MacroCalendarInterpretationView =
  | Readonly<{ state: 'ready'; text: string; generatedAt: string; evidenceScope: readonly string[]
    /**
     * **推送给客户的那一份原文**（标题 + 正文，逐字）：抽屉第一块读它，不许自己从正文拼第二份。
     * 没推成 / 没推过就没有这个键——那一块整块不画（不写「未推送」占位）。
     */
    delivered?: Readonly<{ title: string; body: string }>
    /** 第几版：手动重生成会 +1，界面据此看出「这是新一份」。 */
    generation?: number }>
  | Readonly<{ state: 'not-applicable'; failureCode?: 'tier-never' }>
  | Readonly<{ state: 'failed'; failureCode: string }>
  /**
   * 没生成。**为什么要带 `failureCode`**（Chief 2026-12-13）：用户点「未生成」那颗后界面什么反应都没有，
   * 因为服务侧每个早退点都只回一个裸 `absent`。现在服务侧按 `event-unresolved` / `no-actual` /
   * `tier-never` 回具体原因，界面照它说人话；实在没有原因（旧服务）才显示「原因未记录」。
   */
  | Readonly<{ state: 'absent'; failureCode?: string }>

export type MacroCalendarInterpretationInput = Readonly<{
  eventKey: string
  /** 读者界面语言：一份解读只服务一种语言，语言变了重新生成。 */
  locale: 'zh-CN' | 'en-US'
}>

export const MACRO_ECONOMIC_CALENDAR_JOB_HANDLER = 'market-intelligence.refreshMacroCalendar' as const

export type QueryMacroEconomicCalendarMonthInput = { month: `${number}-${string}`; asOf: string; maxEvents?: number }
export type GetMacroEconomicCalendarEventDetailInput = { eventKey: string; asOf: string }
/**
 * The reader's own release time. The instant is canonical UTC and the date is the day they chose:
 * the two must describe the same moment, and the store refuses the pair otherwise. The editor is
 * deliberately allowed to set either, so a release moved across a day is expressible.
 */
export type SetMacroEconomicCalendarReleaseTimeInput = { eventKey: string; scheduledAt: string; scheduledDate: string }
export type ClearMacroEconomicCalendarReleaseTimeInput = { eventKey: string }
export type MacroEconomicCalendarReleaseTimeResult =
  | { state: 'saved'; scheduledAt: string; scheduledDate: string }
  | { state: 'cleared' }
  | { state: 'rejected' }
/**
 * 读者自己填的「市场预期 / 公布值」。
 *
 * 身份用**值身份三位组**（国家｜指标码｜期次），服务端拼成 `valueKey` 落库——**分隔符不上线**。
 * 不用页面那个每批轮换的 `eventKey`，也不用带 provider / locale 的 `observationKey`：
 * 换源或切界面语言之后，读者填的数必须还找得到。
 *
 * 两侧都可缺省：**缺省或空串 = 这一侧没有覆盖**（即清除这一侧），两侧都空 = 整条覆盖消失。
 * 文本原样保存（只 trim），不解析单位、不猜量级——比较交给 `resolveCalendarManualValues` 一处。
 */
export type SetMacroEconomicCalendarManualValueInput = { countryCode: string; metricKey: string; periodKey: string; consensus?: string; actual?: string }
export type ClearMacroEconomicCalendarManualValueInput = { countryCode: string; metricKey: string; periodKey: string }
/** 与发布时间覆盖同形：只报结果，不回传值（值由下一次读取给出）。 */
export type MacroEconomicCalendarManualValueResult = { state: 'saved' | 'cleared' | 'rejected' }
export type ManualBlsIcsInput = { body: string; truncated: boolean }
export type RefreshBlsEmploymentReleaseInput = Readonly<{ eventKey: string; confirmed: true }>
export type RefreshBlsEmploymentReleaseResult = Readonly<{ state: 'updated' | 'unchanged' | 'unavailable' }>
export type RefreshFedFomcDecisionInput = Readonly<{ eventKey: string; confirmed: true }>
export type RefreshFedFomcDecisionResult = Readonly<{ state: 'updated' | 'unchanged' | 'unavailable' }>
export type SyncBlsEmploymentScheduleInput = Readonly<{ year: `${number}` }>
export type SyncBlsScheduleAndValuesResult =
  | Readonly<{
    state: 'completed'
    schedule: 'updated' | 'unchanged'
    values: Readonly<{
      cpi: 'updated' | 'current' | 'not-required' | 'unavailable'
      employment: 'updated' | 'current' | 'not-required' | 'unavailable'
    }>
  }>
  | Readonly<{ state: 'unavailable' }>

export const macroCalendarProviderSettingsPolicy = {
  providerIds: ['macro-calendar-fed', 'macro-calendar-bea'],
  scheduleHealthStates: ['never-run', 'healthy', 'degraded', 'failed'],
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const

export type MacroCalendarSettingsProviderId = typeof macroCalendarProviderSettingsPolicy.providerIds[number]
export type MacroCalendarProviderPageState = {
  providerId: MacroCalendarSettingsProviderId
  enabled: boolean
  scheduleHealth: typeof macroCalendarProviderSettingsPolicy.scheduleHealthStates[number]
  lastCompletedAt?: string
  consecutiveFailures: number
}
export type MacroCalendarProviderPageResult =
  | { state: 'available'; providers: readonly MacroCalendarProviderPageState[] }
  | { state: 'unavailable'; failureCode: 'provider-settings-unavailable' }
export type SaveMacroCalendarProviderInput = { providerId: MacroCalendarSettingsProviderId; enabled: boolean }
export type MacroCalendarProviderActionResult =
  | { state: 'saved'; provider: MacroCalendarProviderPageState }
  | { state: 'queued'; providerId: MacroCalendarSettingsProviderId }
  | { state: 'completed'; providerId: MacroCalendarSettingsProviderId; outcome: 'succeeded' | 'failed' }
  | { state: 'skipped'; failureCode: 'provider-disabled' | 'provider-unavailable' }
  | { state: 'failed'; failureCode: 'provider-settings-unavailable' }

export type DashboardSourceConnectionFailureCode =
  | 'credential-not-configured'
  | 'transport-unavailable'
  | 'request-timeout'
  | 'response-unavailable'

export type DashboardSourceConnectionResult =
  | Readonly<{ state: 'succeeded' }>
  | Readonly<{ state: 'failed'; failureCode: DashboardSourceConnectionFailureCode }>

export type TestMacroCalendarProviderConnectionInput = {
  providerId: MacroCalendarSettingsProviderId
}

export type SafeMacroCalendarScheduleRule = Readonly<{
  mode: 'interval'
  intervalSeconds: number
  anchor: 'last-complete'
  startupCatchUp: true
  runNowAvailable: true
}>

export type MacroCalendarProviderScheduleResult =
  | Readonly<{ state: 'available'; providerId: MacroCalendarSettingsProviderId; schedule: SafeMacroCalendarScheduleRule }>
  | Readonly<{ state: 'unavailable'; failureCode: 'provider-settings-unavailable' }>

export type ManualBlsIcsPreview =
  | {
    state: 'ready'
    totalEvents: number
    supportedReleaseGroups: number
    generatedEvents: number
    unsupportedEvents: number
    insertedCount: number
    rescheduledCount: number
    unchangedCount: number
  }
  | { state: 'failed'; failureCode: 'invalid-file' | 'unsupported-calendar' | 'no-supported-events' | 'persistence-failed' }

export type ManualBlsIcsImportResult =
  | {
    state: 'imported'
    totalEvents: number
    supportedReleaseGroups: number
    generatedEvents: number
    unsupportedEvents: number
    insertedCount: number
    rescheduledCount: number
    unchangedCount: number
  }
  | {
    state: 'unchanged'
    totalEvents: number
    supportedReleaseGroups: number
    generatedEvents: number
    unsupportedEvents: number
    unchangedCount: number
  }
  | { state: 'failed'; failureCode: 'invalid-file' | 'unsupported-calendar' | 'no-supported-events' | 'persistence-failed' }

export type MacroEconomicCalendarValueView = {
  displayValue: string
  numericValue?: number
  numericLowerBound?: number
  numericUpperBound?: number
  unit?: string
}

/** FedFomcOfficialValueProjectionPolicy: safe revision status, never evidence identity. */
export const fedFomcOfficialValueProjectionPolicy = Object.freeze({ revisedCaveat: 'official-value-revised' } as const)

export const macroEconomicCalendarPublicEventFields = [
  'eventKey', 'releaseGroupKey', 'eventFamily', 'titleKey', 'countryCode', 'importance',
  'periodKey', 'lifecycleState', 'coverage', 'scheduledDate', 'scheduledAt', 'releaseTimeSource', 'conventionScheduledAt', 'officialReleaseDate', 'publishedAt',
  'detectedAt', 'createdAt', 'actualDetectedAt', 'actual', 'previous', 'consensus', 'consensusState', 'surprise', 'providerIds', 'caveats'
] as const

export type MacroEconomicCalendarEventView = {
  eventKey: string
  releaseGroupKey: string
  eventFamily: string
  titleKey: string
  countryCode: 'US'
  /**
   * 重要度：**可缺省**。官方记录自己带这一列，读侧照抄，不在渲染层假定某一档——
   * 记录里没有就不出这个字段，详情显示「未提供」（用户 2026-11-15：宁可少说，不许多说）。
   */
  importance?: MacroEconomicCalendarImportance
  periodKey: string
  lifecycleState: 'scheduled' | 'released' | 'cancelled'
  coverage: 'available' | 'partial' | 'unavailable'
  scheduledDate: string
  scheduledAt?: string
  /**
   * Which of the three sources supplied `scheduledAt`. `convention-default` is this product's own
   * expectation (the family's customary release time), never a time the source published — without
   * this field a convention would be indistinguishable from an official schedule.
   */
  /**
   * 时刻从哪来：源给的 / 惯例补的 / **读者手填的** / **网上补录的**（我方取证）/ 只有日期。
   * `web-backfill` 与 `user-edited` 分开（用户 2026-12-10 第②句）：网上补录永不覆盖手填，
   * 界面上也要分得清哪个是你自己给的。
   */
  releaseTimeSource: 'official' | 'convention-default' | 'user-edited' | 'web-backfill' | 'date-only'
  /** 网上补录的域名（`releaseTimeSource === 'web-backfill'` 时才有）；手填与源值都没有。 */
  releaseTimeDomain?: string
  /** Our expectation for this family's release instant, even when something else outranked it. */
  conventionScheduledAt?: string
  officialReleaseDate?: string
  publishedAt?: string
  detectedAt: string
  /**
   * 这条事件**第一次落库**的时刻。后续修订、替换都不改变它——所以它不是 `detectedAt`
   * （当前有效行的检测时刻，会被修订刷新），也不是 `min(recorded_at)`（替换式来源删旧行后
   * 只剩最新一行，`min` 会取到这次替换的写入时刻）。持久化在
   * `mi_macro_calendar_event_first_seen`。**本机写入时刻，不受 as-of 约束**——它是"这条记录
   * 何时存在"，不是某次读取看到的事实。旧事件不回填，因此可能是 `undefined`（未知，不是"没有"）。
   *
   * **共享视图、仅详情填充；冻结快照不得携带（有守卫）。**
   */
  createdAt?: string
  /**
   * **第一次拿到非空实际值那一刻的来源观测时刻**。不是发布时间、不是日历时刻、不是本机刷新
   * 时刻。持久化同上（替换后那行已不存在，不能事后聚合）。
   *
   * **共享视图、仅详情填充；冻结快照不得携带（有守卫）。**
   */
  actualDetectedAt?: string
  actual?: MacroEconomicCalendarValueView
  previous?: MacroEconomicCalendarValueView
  /**
   * Market consensus. Not hardcoded to null: the official calendar has no consensus
   * source, while the 0xRouter market calendar does provide one, and the expected
   * difference (actual against consensus) cannot be computed without it.
   */
  consensus: MacroEconomicCalendarValueView | null
  consensusState: 'available' | 'unavailable'
  /** Present only when both actual and consensus exist. */
  surprise: 'beat' | 'miss' | 'inline' | 'consensus-unavailable'


  providerIds: readonly string[]
  caveats: readonly string[]
}

export type MacroEconomicCalendarQueryResult<T> = {
  schemaVersion: number
  queryId: string
  asOf: string
  servedAt: string
  resultHash: string
  coverage: ReadonlyArray<{
    providerId: string
    schedule: 'available' | 'partial' | 'unavailable'
    actual: 'available' | 'partial' | 'unavailable'
    lastSuccessAt?: string
    caveats: readonly string[]
  }>
  caveats: readonly string[]
  data: T
}
