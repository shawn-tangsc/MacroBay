// Product-owned public boundary for design 122. No storage/provider-native identities.
/**
 * **拿到实际值之后要升级成 `published` 的那几档**（迁移/启动归一用）。
 *
 * `scheduled` = 源还没标发布、`missing` = 过了发布时点却没有值：这两种在**有实际值**的那一刻
 * 就不再成立，必须升成 `published`。语义写在契约里、调用点只读它——2026-11-19 的守卫红就是
 * 有人在归一逻辑里又抄了一遍 `'missing' || 'scheduled'` 两个状态字面量。
 */
export const releaseStatusesPromotedByValue: readonly (typeof marketCalendarPublicPolicy.releaseStatuses)[number][] =
  Object.freeze(['scheduled', 'missing'])

export const marketCalendarPublicPolicy = Object.freeze({
  /**
   * 覆盖口径的**闭集**：只有这两档，一处定义。
   * 加一档 = 改这里 + 补齐所有消费侧的显式分支；`coverageClosedSet.test.ts` 会盯着
   * 「档位与消费点是否同步」，避免新档位在抽屉里悄悄变成「整行不收」。
   */
  coverage: ['available', 'observed-unverified'] as const,
  maximumEvents: 100, pageBytes: 256 * 1024, eventBytes: 8 * 1024, textCharacters: 512, textBytes: 1024,
  /** Bound on the stable observation identity a projection may carry. */
  maximumObservationKeyChars: 256,
  monthPattern: /^\d{4}-(?:0[1-9]|1[0-2])$/,
  instantPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  opaquePattern: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
  kinds: ['economic-indicator', 'financial-event', 'central-bank-activity'],
  /**
   * 休市信息的三态（R47 §5.1）——**唯一一处**：
   * - `available`：这一年两个 scope 都拉成功过，缺行＝那天确实没有休市；
   * - `unavailable`：这一年的表没拉到 / 拉失败（读不到，**不许画成开市**）；
   * - `disabled`：读者把源关了（不画标记，但整页照常出事件）。
   */
  dayNotesStates: ['available', 'unavailable', 'disabled'] as const,
  /** 交易时段所在的交易所与假日辖区：第一批只有这两个（别的辖区不进表，也不许套美国文案）。 */
  dayNoteExchange: 'XNYS',
  dayNoteCountry: 'USA',
  dayNoteLocalTimePattern: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
  maximumDayNotes: 31,
  /**
   * 期权到期规模的四态（R46 §2⑤）：三种「没有数字」必须分开——
   * - `not-collected`：这个源还一次都没采到过（未接入/未开始采集）；
   * - `unreadable`：采过，但这一次/这一档没有快照（暂时读不到）；
   * - `missing-underlying-price`：采到了，但缺标的价（未提供）；
   * - `available`：两条腿都有数。
   */
  optionsExpiryStates: ['available', 'not-collected', 'unreadable', 'missing-underlying-price'] as const,
  maximumOptionsExpiryEntries: 31,
  importance: ['high', 'medium', 'low'],
  /** 发布状态闭集（六值）：**唯一定义在这里**，别处只许引用，不许再写一遍字面量。 */
  releaseStatuses: ['scheduled', 'published', 'cancelled', 'unknown', 'backfilling', 'missing'], countryCodePattern: /^[A-Z]{2,3}$/, forbiddenCountryCodes: ['ZZ'],
  /**
   * `no-locale-rows`：这条来源**根本不发布该语言**（今天：`financial-events` /
   * `central-bank-activities` 的 en 请求永远返回空数组）。它与 `success-empty`
   * （这个月确实没有事件）是两件事，不能合成一句——前者去换语言或换来源，后者就是没有。
   */
  statuses: ['success', 'success-empty', 'all-skipped', 'partial', 'unavailable', 'no-locale-rows'],
  /** Batch-level verdicts. `storage-pressure` is a refused write (the shared calendar is full),
   *  not a transport failure, so a reader can tell "wait" from "storage is down". */
  refreshFailures: ['input-invalid', 'disabled', 'credential-not-configured', 'readiness-unavailable', 'busy', 'storage-unavailable', 'storage-pressure'],
  /** The verdicts and origins one individual source attempt may carry. */
  attemptFailures: ['input-invalid', 'credential-not-configured', 'response-unavailable',
    'archive-unavailable', 'parse-unavailable', 'storage-unavailable', 'storage-pressure'],
  attemptTriggers: ['manual', 'automatic'],
  /**
   * 事件类型 → 该类型事件的来源身份，**按位置与 `kinds` 对齐**。
   *
   * 位置必须是三个：读回时靠它把每一行观测反查回它的事件类型（经济指标 / 金融事件 /
   * 央行活动），压成一条会让另两类事件反查不到源。三条都指向同一次采集产出的那三类身份，
   * 所以它是「映射」，不是「采集清单」——采集清单见 `collectionFeeds`。
   */
  feedByKind: ['macro-calendar-narwhal-economic-data', 'macro-calendar-narwhal-financial-events',
    'macro-calendar-narwhal-central-bank-activities'],
  /**
   * **当前真正在采的 feed：唯一一份采集清单**（2026-11-24 收成一份）。
   *
   * 这里原来还有一份内容完全相同、只换了名字的 `descriptors`——于是「补采排哪些源」和
   * 「补采结果校验哪些源」读的是两张表，任何一边改了另一边不会红。现在只有这一份：
   * 补采目标、结果校验、采集来源状态读数、尝试台账的已知 id 全部用它。
   *
   * **判定不读它**：新鲜度只看标准表 `max(observed_at)`（用户 2026-11-16 定死）；
   * 这份清单只回答「要采哪几个源」。
   */
  collectionFeeds: ['macro-calendar-0xrouter-economic-data', 'macro-calendar-0xrouter-financial-events',
    'macro-calendar-0xrouter-central-bank-activities'],
  /**
   * 一条事件可以来自哪些**源 feed**。`source` 原来只有 `'Narwhal' | '0xRouter'` 两档，
   * 表达不了「官方 BLS 发的」，于是官方行被标成旧源。现在以 feed id 为真值，
   * 两个旧值保留只为兼容还没迁移的旧行，**新写入不许再用旧值**。
   */
  sourceFeeds: [
    'macro-calendar-narwhal-economic-data', 'macro-calendar-narwhal-financial-events',
    'macro-calendar-narwhal-central-bank-activities',
    // 0xRouter 三路 2026-11-16 接回采集后进标准表：它们**也是真来源**，读侧必须能指名道姓，
    // 否则新进来的每一行都落 `unspecified`（界面把来源画成「未知」）。
    'macro-calendar-0xrouter-economic-data', 'macro-calendar-0xrouter-financial-events',
    'macro-calendar-0xrouter-central-bank-activities',
    'macro-calendar-bls', 'macro-calendar-bea',
    'macro-calendar-fed',
    /* 交易场所（R46）：Deribit 的期权到期事件。它不是日历采集源、没有独立作业与开关，
       但适配器会把这个来源写进行上，闭集里缺它整页就判非法（读者看到「读不到」）。 */
    'deribit-options',
    'macro-structure-rule' /* 规则日程：我们按规则算出来的，不冒充别的源、也不落「未知」 */
  ],
  /**
   * 来源认不出时的值。**不许退回旧源**（`0xRouter` 删掉之后那会是个不存在的来源），
   * 也不许把这条发布藏起来——「不知道来源」不等于「没有这次发布」。
   */
  unspecifiedSource: 'unspecified',
  /** Bounded catch-up for the daily briefing: one collection, one shared deadline. */
  refreshNow: { defaultTimeoutMs: 90_000, minimumTimeoutMs: 1_000, maximumTimeoutMs: 120_000 },
  methods: { refresh: 'intelligence.macro.marketCalendar.refreshManual', query: 'intelligence.macro.marketCalendar.queryMonth',
    /**
     * **只读**：某月「进不了标准表」的观测（渲染专用，用户 2026-11-16 定）。
     * 与 `queryMonth` 同一族、同一个前缀——另开一个前缀会让「日历的读」散成两族。
     */
    queryUnmappedMonth: 'intelligence.macro.marketCalendar.queryUnmappedMonth',
    /** 事件清单（一行一个事件身份，渲染专用只读口）：核对「每个事件去哪看官方发布」。 */
    queryEvents: 'intelligence.macro.marketCalendar.queryEvents',
    /** 映射规则表（只读，渲染专用）：现有规则 + 库里未映射的源内 id。 */
    queryMappingRules: 'intelligence.macro.marketCalendar.queryMappingRules',
    /**
     * **按事件身份取各来源写了什么**（只读，渲染专用）：`#47` 详情分块与 `#40` 冲突共用。
     * 双源读取——修订表给「谁在什么时候写过什么」（只有官方来源），标准表给「每个来源当前的值」。
     */
    queryEventSourceWrites: 'intelligence.macro.marketCalendar.queryEventSourceWrites',
    /**
     * **数值修订审计**（只读，渲染专用，2026-11-20）：某一格历次被谁在什么时候改成了什么。
     * 只给事件详情并列行用；三态（有记录 / 没记录 / 读不到）由读口给，界面不再自己判。
     */
    queryValueRevisions: 'intelligence.macro.marketCalendar.queryValueRevisions',
    /**
     * **标准码表整表**（只读，渲染专用，2026-11-17）：弹框「码表」页签用。244 行一次下发，
     * 每行带官网页（待补带闭集理由，**不许空链接**）与「有多少个源内 id 认得它」（不下发 id 列表）。
     */
    queryCodeTable: 'intelligence.macro.marketCalendar.queryCodeTable',
    /**
     * **事件清单**（只读，渲染专用，2026-11-18）：经济事件与央行活动单独一页，**不参与映射**。
     * 一行 = 一场事件；与经济指标分两个读口，事件没有统计期这件事才说得清。
     */
    queryEventList: 'intelligence.macro.marketCalendar.queryEventList',
    getCollectionFreshness: 'intelligence.macro.marketCalendar.getCollectionFreshness',
    refreshNow: 'intelligence.macro.marketCalendar.refreshNow' }
} as const)
/**
 * **「可存国家码」的唯一谓词**（用户 2026-11-17）：形状 + 禁用码，写入侧与读取侧都调它。
 *
 * 之前形状正则有**三份**（合同常量、storage validation、storage contracts），读写两侧还各有一套：
 * 一旦上游给出 `ZZ`，数据能写进标准表、读侧却整页判非法 → 读者看到「读不到」。
 * 一个规则一个谓词，这类分叉就不可能发生——grep 表只需要证明调用点。
 */
export type CountryCodeVerdict =
  /** 可以落地（已归一或原样保留）。 */
  | Readonly<{ state: 'code'; code: string }>
  /**
   * **没有国家，但这一行保留**。`reason` 分两种，不能共用：
   * - `absent`：源就没给国家；
   * - `placeholder`：源给了占位码（如 `ZZ`）——**必须能被数出来**，否则它从「丢行」变成
   *   「静默归为无国家」，仍然不可见（用户 2026-11-17）。
   */
  | Readonly<{ state: 'none'; reason: 'absent' | 'placeholder' }>
  /** 形状都不像：这是畸形输入，按调用方的策略整批判非法。 */
  | Readonly<{ state: 'invalid' }>

/**
 * **三态**，不是布尔（用户 2026-11-17）：用 `false` 同时表示「这一行没有国家」和「这批数据非法」，
 * 就是三路采集同时挂掉的复现条件——一行没有国家只是这一行降级，不该让整批失败。
 */
export function resolveCountryCode(value: unknown): CountryCodeVerdict {
  if (value === undefined || value === null) return { state: 'none', reason: 'absent' }
  if (typeof value !== 'string') return { state: 'invalid' }
  const trimmed = value.trim()
  if (trimmed === '') return { state: 'none', reason: 'absent' }
  if (!marketCalendarPublicPolicy.countryCodePattern.test(trimmed)) return { state: 'invalid' }
  // 占位码（如 `ZZ`）：按「无国家」处理，**行保留**，并计入未知码日志——不是非法输入。
  if ((marketCalendarPublicPolicy.forbiddenCountryCodes as readonly string[]).includes(trimmed)) {
    return { state: 'none', reason: 'placeholder' }
  }
  return { state: 'code', code: trimmed }
}

/** 便捷判断：只问「能不能落地」，用于读取侧校验（`none` 与 `invalid` 都不可落地）。 */
export function isStorableCountryCode(value: unknown): value is string {
  return resolveCountryCode(value).state === 'code'
}

export type MarketCalendarScope = Readonly<{ month: string; locale: 'zh' | 'en' }>
export type MarketCalendarQuery = MarketCalendarScope & Readonly<{ asOf: string; cursor?: string }>
export type MarketCalendarValue = Readonly<{ displayValue: string }> | null
// 类型块抽到独立模块（体积门禁），这里同时 re-export 与本地引入——本地用它们做形状与守卫。
export type { MarketCalendarEvent, MarketCalendarOfficialLink } from './marketCalendarEventContracts'
import type { MarketCalendarEvent, MarketCalendarOfficialLink } from './marketCalendarEventContracts'

export type MarketCalendarRefreshAttempt = Readonly<{ state: 'succeeded' | 'failed'; attemptedAt: string
  failureCode?: typeof marketCalendarPublicPolicy.attemptFailures[number]
  trigger?: typeof marketCalendarPublicPolicy.attemptTriggers[number] }>
export type MarketCalendarSource = Readonly<{ eventType: MarketCalendarEvent['eventType']; status: typeof marketCalendarPublicPolicy.statuses[number]; sourceObservedAt: string | null;
  latestAttempt?: MarketCalendarRefreshAttempt
  /**
   * 这一类事件背后的源，**最近一次成功采集批次**的时刻。
   *
   * 与 `sourceObservedAt` 是两个问题：后者是「来源最后一次给出这一条」（翻到几年前那个月当然很旧），
   * 前者是「我们这边最近一次成功采到东西」。只有后者能回答「这条源是不是停了」——2026-11-16
   * Narwhal 自 11-13T13:20Z 起零产出，界面却一路正常，就是没人回答过这个问题。
   */
  lastBatchAt?: string
  /** 连续错过 N 个自己的采集周期（判据在 `marketCalendarFeedLiveness`）。从未成功过的源不判。 */
  collectorSilent?: boolean }>
export type { MarketCalendarDayNote, MarketCalendarOptionsExpiry, MarketCalendarOptionsExpiryLeg,
  MarketCalendarOptionsExpirySeriesEntry } from './marketCalendarPageFieldContracts'
import type { MarketCalendarDayNote, MarketCalendarOptionsExpiry } from './marketCalendarPageFieldContracts'
import { isDayNotesStateForPage, isOptionsExpiryForPage, officialSourceOverrideOk, webBackfillAlternatesFieldOk, type MarketCalendarPageFieldPrimitives } from './marketCalendarPageFieldContracts'
export type MarketCalendarPage = Readonly<{ state: 'available'; month: string; locale: 'zh' | 'en'; asOf: string;
  events: readonly MarketCalendarEvent[]; sources: readonly MarketCalendarSource[];
  /**
   * 库里最早一天有数据的日期（`YYYY-MM-DD`）。**空月要说清是「没有事件」还是「早于数据起点」**
   * ——两者对读者是两件事：一个是那天确实没发布，一个是我们还没有那段数据。
   * 没有数据时是 `null`（事实）；字段缺席＝这条写入路径没带上（当成「不知道」，不许当成起点）。
   */
  dataStartDate?: string | null; nextCursor?: string
  /** 当月的整天标记（可选：旧消费者与旧快照没有这个字段，等于「这条写入路径没带上」）。 */
  dayNotes?: readonly MarketCalendarDayNote[]
  dayNotesState?: typeof marketCalendarPublicPolicy.dayNotesStates[number]
  /** 当月的期权到期规模（可选；缺席＝不是这条写入路径，不是「没有到期」）。 */
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[] }> |
  Readonly<{ state: 'unavailable'; failureCode: 'input-invalid' | 'query-unavailable' }>
export type MarketCalendarRefreshResult = Readonly<{ state: 'completed' | 'partial' | 'unavailable';
  sources: readonly MarketCalendarSource[]; failureCode?: typeof marketCalendarPublicPolicy.refreshFailures[number] }>
/**
 * How old the calendar actually is, for a consumer that must tell "nothing happened" from
 * "we could not see anything".
 *
 * `lastCollectedAt` is the **oldest** latest-success among the enabled sources, so one live
 * source cannot hide a stopped one; `null` means no enabled source has ever collected, which
 * is a fact, not a failure. `latestAttempt` says why the last try ended, including a failure
 * that never moved `lastCollectedAt`.
 */
export type MarketCalendarCollectionFreshness = Readonly<{
  descriptorId: string
  lastCollectedAt: string | null
  latestAttempt?: MarketCalendarRefreshAttempt
}>
/**
 * Four outcomes, and `timeout` is its own: the reader must be told "we did not finish in
 * time", never "the collection failed" — the two sentences lead to different actions.
 * `collected` means the batch stored; the caller may then read the same query the page uses.
 */
export type MarketCalendarRefreshNowResult =
  | Readonly<{ state: 'collected'; sources: readonly string[] }>
  | Readonly<{ state: 'unchanged' }>
  | Readonly<{ state: 'failed'; failureCode: string }>
  | Readonly<{ state: 'timeout'; timeoutMs: number }>
/* 写入失败键的形状与校验拆在独立模块（体积门禁）；re-export，调用方路径不变。 */
import { isMarketCalendarWriteFailureView, type MarketCalendarWriteFailureView } from './marketCalendarWriteFailureContract'
export { isMarketCalendarWriteFailureView, type MarketCalendarWriteFailureView } from './marketCalendarWriteFailureContract'

export type MarketCalendarFreshness =
  | Readonly<{ state: 'available'; asOf: string; lastCollectedAt: string | null
    sources: readonly MarketCalendarCollectionFreshness[]
    /** 可选：只有真的有写入失败时才带（键集严格，带就必须合法）。 */
    writeFailure?: MarketCalendarWriteFailureView }>
  | Readonly<{ state: 'unavailable'; failureCode: 'query-unavailable' }>

export function marketExact(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false
    const keys = Reflect.ownKeys(value)
    return required.every(key => keys.includes(key)) && keys.every(key => typeof key === 'string' &&
      (required.includes(key) || optional.includes(key)) && 'value' in Object.getOwnPropertyDescriptor(value, key)!)
  } catch { return false }
}
export function marketInstant(value: unknown): value is string {
  return typeof value === 'string' && marketCalendarPublicPolicy.instantPattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}
function scope(value: Record<string, unknown>): boolean {
  return typeof value.month === 'string' && marketCalendarPublicPolicy.monthPattern.test(value.month) && (value.locale === 'zh' || value.locale === 'en')
}
export function isMarketCalendarScope(value: unknown): value is MarketCalendarScope {
  return marketExact(value, ['month', 'locale']) && scope(value)
}
export function isMarketCalendarQuery(value: unknown): value is MarketCalendarQuery {
  return marketExact(value, ['month', 'locale', 'asOf'], ['cursor']) && scope(value) && marketInstant(value.asOf) &&
    (!Object.hasOwn(value, 'cursor') || typeof value.cursor === 'string' && marketCalendarPublicPolicy.opaquePattern.test(value.cursor))
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= marketCalendarPublicPolicy.textCharacters &&
    new TextEncoder().encode(value).length <= marketCalendarPublicPolicy.textBytes && !/[\u0000-\u001f\u007f]/u.test(value)
}
function display(value: unknown): value is MarketCalendarValue {
  return value === null || marketExact(value, ['displayValue']) && text(value.displayValue) && !['-', '--', '—', 'n/a', 'null'].includes(value.displayValue.toLowerCase())
}
export function isMarketCalendarOfficialLink(value: unknown, providerScheduledAt?: string): value is MarketCalendarOfficialLink {
  if (!marketExact(value, ['officialEventKey', 'officialPeriodKey', 'officialScheduledDate', 'officialScheduledAt',
    'officialDetectedAt', 'timeDisplaySource', 'displayScheduledAt']) || !text(value.officialEventKey) ||
    !text(value.officialPeriodKey) || !marketInstant(value.officialDetectedAt) ||
    typeof value.officialScheduledDate !== 'string' || !marketInstant(`${value.officialScheduledDate}T00:00:00.000Z`)) return false
  if (value.timeDisplaySource === 'official-scheduled') return marketInstant(value.officialScheduledAt) && value.displayScheduledAt === value.officialScheduledAt
  if (value.officialScheduledAt !== null) return false
  if (value.timeDisplaySource === 'provider-scheduled') return marketInstant(providerScheduledAt) && value.displayScheduledAt === providerScheduledAt
  return value.timeDisplaySource === 'date-only' && value.displayScheduledAt === null && providerScheduledAt === undefined
}
/**
 * **「这条事件的来源认不认得」的唯一谓词**：feed 闭集 + 两个还没迁移完的旧源值 + `unspecified`。
 *
 * 读写两侧各写一份名单，分叉就会出现：渲染层原来手写「两个旧源值」的名单，加了交易场所
 * `deribit-options` 之后，页里有到期那条、界面这一层却把它丢掉了（2026-11-27 真机）。
 * 判据只留这一处，读侧校验与渲染层的收行都问它。
 */
export function isMarketCalendarEventSource(value: unknown): value is MarketCalendarEvent['source'] {
  return ((marketCalendarPublicPolicy as { sourceFeeds: readonly string[] }).sourceFeeds as readonly unknown[])
    .concat(['Narwhal', '0xRouter', marketCalendarPublicPolicy.unspecifiedSource]).includes(value)
}
/**
 * 生效值来源：只许这两种取值，`updatedAt` 可选（没有覆盖时整块不出现）。
 *
 * 导出只为一件事：渲染层把整页事件重拼成自己的对象时（`marketEventOf`），这一块也要**透传**
 * ——不导出就会在那一层再写一份闭集，两处定义迟早分叉（2026-11-28 指标抽屉少传这个字段，
 * 读者存完值的行尾「· 人工」永远不出现）。
 */
export function isMarketCalendarValueSources(value: unknown): value is NonNullable<MarketCalendarEvent['valueSources']> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  // 三档来源：源、读者手填、**网上回补**（用户 2026-12-07）。闭集只此一处，渲染层不另写一份。
  const sides = ['source', 'manual', 'web-backfill']
  const fields = ['actual', 'consensus', 'previous', 'updatedAt']
  return Object.getOwnPropertyNames(record).every((field) => fields.includes(field)) &&
    (record.actual === undefined || sides.includes(String(record.actual))) &&
    (record.consensus === undefined || sides.includes(String(record.consensus))) &&
    (record.previous === undefined || sides.includes(String(record.previous))) &&
    (record.updatedAt === undefined || marketInstant(record.updatedAt))
}

/**
 * **网上回补来源的形状**（用户 2026-12-07）：按测度存域名 / 网址 / 抓取时刻，三个都必须是可用文本。
 *
 * 单独一个导出与 `isMarketCalendarValueSources` 同一个理由：渲染层重拼事件时要**原样透传**这块，
 * 不能在那里再写一份闭集。
 */
export function isMarketCalendarWebBackfill(value: unknown): value is NonNullable<MarketCalendarEvent['webBackfill']> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return Object.getOwnPropertyNames(record).every((field) => field === 'actual' || field === 'previous' || field === 'consensus') &&
    Object.values(record).every((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
      const provenance = entry as Record<string, unknown>
      return Object.getOwnPropertyNames(provenance).every((field) => field === 'domain' || field === 'sourceUrl' || field === 'fetchedAt') &&
        text(provenance.domain) && text(provenance.sourceUrl) && marketInstant(provenance.fetchedAt)
    })
}

export function isMarketCalendarEvent(value: unknown): value is MarketCalendarEvent {
  return marketExact(value, ['eventKey', 'title', 'countryCode', 'eventType', 'scheduledAt', 'consensus',
    'providerPrevious', 'providerActual', 'source', 'sourceObservedAt', 'coverage'], [
    // `importance` 可选：源没说就没有这个字段（缺省 ≠ 某个更低的重要度）。
    'importance', 'officialLink', 'countryName', 'countryNameFull', 'observationKey', 'eventNameKey', 'seriesId',
    'measureKeys',
    'periodKey', 'firstScheduledDate',
    'releaseCount', 'releaseDates',
    'hierarchy', // 指标层级；漏它 → 带层级的事件非法 → 整页被判读不到（2026-11-30）
      // 切到标准表后适配器**每行都写**这四个（时间精度、生命周期、行类型、来源真值）。
      // 白名单里没有它们时，`marketExact` 判 false → 整页非法 → 读者看到「读不到」，
      // 而行级断言全绿（那一层不跑页面校验）。
      'timePrecision', 'releaseStatus', 'rowKind', 'sourceFeedId', 'releaseTimeSource',
    // `releaseDates` 也在事件类型上（`marketCalendarEventContracts.ts`）：同一条发布发过多次时列出来，
    // 详情那一行就靠它。白名单漏了它，页面出口 `marketExact` 直接判非法——真实 11 月整月有 4 条
    // 带这个字段，于是整页「读不到」，而行级断言全绿（2026-11-30 的回归就是这么来的）。
    // 读者自己填的数只带来一个来源字段；不带它的时候页面形状与今天逐字一致。
    'valueSources', 'webBackfill', 'sourceTitle', 'webBackfillAlternates', 'releaseTimeSource', 'releaseTimeDomain', 'officialSourceOverride']) &&
    (!Object.hasOwn(value, 'valueSources') || isMarketCalendarValueSources((value as { valueSources?: unknown }).valueSources)) &&
    (!Object.hasOwn(value, 'webBackfill') || isMarketCalendarWebBackfill((value as { webBackfill?: unknown }).webBackfill)) && webBackfillAlternatesFieldOk(value as Record<string, unknown>) && (!Object.hasOwn(value, 'releaseTimeDomain') || text(value.releaseTimeDomain)) && (!Object.hasOwn(value, 'officialSourceOverride') || officialSourceOverrideOk(value as Record<string, unknown>)) && (!Object.hasOwn(value, 'sourceTitle') || text((value as { sourceTitle?: unknown }).sourceTitle)) &&
    (!Object.hasOwn(value, 'timePrecision') || value.timePrecision === 'minute' || value.timePrecision === 'date') &&
    (!Object.hasOwn(value, 'releaseStatus') || (marketCalendarPublicPolicy.releaseStatuses as readonly string[]).includes(String(value.releaseStatus))) &&
    (!Object.hasOwn(value, 'rowKind') || value.rowKind === 'release' || value.rowKind === 'estimate') && (!Object.hasOwn(value, 'releaseTimeSource') || value.releaseTimeSource === 'user-edited' || value.releaseTimeSource === 'web-backfill') &&
    (!Object.hasOwn(value, 'sourceFeedId') ||
      (marketCalendarPublicPolicy as { sourceFeeds: readonly string[] }).sourceFeeds.includes(String(value.sourceFeedId)) ||
      value.sourceFeedId === marketCalendarPublicPolicy.unspecifiedSource) &&
    (!Object.hasOwn(value, 'hierarchy') || (typeof value.hierarchy === 'object' && value.hierarchy !== null && !Array.isArray(value.hierarchy))) &&
    (!Object.hasOwn(value, 'releaseCount') || (typeof value.releaseCount === 'number'
      && Number.isSafeInteger(value.releaseCount) && value.releaseCount > 1)) &&
    (!Object.hasOwn(value, 'releaseDates') || (Array.isArray(value.releaseDates) && value.releaseDates.length > 0 &&
      value.releaseDates.every((day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)))) &&
    (!Object.hasOwn(value, 'measureKeys') || (Array.isArray(value.measureKeys) && value.measureKeys.length > 0 &&
      value.measureKeys.every((key) => typeof key === 'string' && key.length > 0 &&
        key.length <= marketCalendarPublicPolicy.maximumObservationKeyChars && !key.includes('|')))) &&
    (!Object.hasOwn(value, 'eventNameKey') || (typeof value.eventNameKey === 'string' && value.eventNameKey.length > 0 && value.eventNameKey.length <= marketCalendarPublicPolicy.maximumObservationKeyChars && !value.eventNameKey.includes('|'))) &&
    (!Object.hasOwn(value, 'seriesId') || (typeof value.seriesId === 'string' && value.seriesId.length > 0 && value.seriesId.length <= marketCalendarPublicPolicy.maximumObservationKeyChars)) &&
    (!Object.hasOwn(value, 'observationKey') || (typeof value.observationKey === 'string' && value.observationKey.length > 0 && value.observationKey.length <= marketCalendarPublicPolicy.maximumObservationKeyChars)) &&
    typeof value.eventKey === 'string' && marketCalendarPublicPolicy.opaquePattern.test(value.eventKey) && text(value.title) &&
    (value.countryCode === null || isStorableCountryCode(value.countryCode)) &&
    (!Object.hasOwn(value, 'countryName') || text(value.countryName)) &&
    marketCalendarPublicPolicy.kinds.includes(value.eventType as never) &&
    (!Object.hasOwn(value, 'importance') || marketCalendarPublicPolicy.importance.includes(value.importance as never)) &&
    marketInstant(value.scheduledAt) && marketInstant(value.sourceObservedAt) && isMarketCalendarEventSource(value.source) &&
    (marketCalendarPublicPolicy.coverage as readonly unknown[]).includes(value.coverage) &&
    [value.consensus, value.providerPrevious, value.providerActual].every(display) &&
    (value.eventType === 'economic-indicator' || value.eventType === 'central-bank-activity' || [value.consensus, value.providerPrevious, value.providerActual].every(item => item === null)) &&
    (!Object.hasOwn(value, 'officialLink') || value.eventType === 'economic-indicator' &&
      isMarketCalendarOfficialLink(value.officialLink, value.scheduledAt as string)) &&
    new TextEncoder().encode(JSON.stringify(value)).length <= marketCalendarPublicPolicy.eventBytes
}
function refreshAttempt(value: unknown): value is MarketCalendarRefreshAttempt {
  return marketExact(value, ['state', 'attemptedAt'], ['failureCode', 'trigger']) &&
    ['succeeded', 'failed'].includes(value.state as string) && marketInstant(value.attemptedAt) &&
    // A reason belongs to a failure, and only to a verdict this boundary can name.
    (!Object.hasOwn(value, 'failureCode') || value.state === 'failed' &&
      marketCalendarPublicPolicy.attemptFailures.includes(value.failureCode as never)) &&
    (!Object.hasOwn(value, 'trigger') || marketCalendarPublicPolicy.attemptTriggers.includes(value.trigger as never))
}
function source(value: unknown): value is MarketCalendarSource {
  return marketExact(value, ['eventType', 'status', 'sourceObservedAt'], ['latestAttempt', 'lastBatchAt', 'collectorSilent']) && marketCalendarPublicPolicy.kinds.includes(value.eventType as never) &&
    marketCalendarPublicPolicy.statuses.includes(value.status as never) &&
    (!Object.hasOwn(value, 'latestAttempt') || refreshAttempt(value.latestAttempt)) &&
    (!Object.hasOwn(value, 'lastBatchAt') || marketInstant(value.lastBatchAt)) &&
    (!Object.hasOwn(value, 'collectorSilent') || typeof value.collectorSilent === 'boolean') &&
    (value.status === 'unavailable' ? value.sourceObservedAt === null : marketInstant(value.sourceObservedAt))
}
/**
 * 「普通的、**数据型**的数组」——形状严到能挡住稀疏数组、额外属性与 getter，但**不看冻结与否**。
 *
 * 判 `writable` / `configurable` 是 2026-11-26 那次真机全空的根因：服务层到处 `Object.freeze`
 * （`calendarDayNotesToPageNotes`、`readOptionsExpiryPageEntries` 的出口），冻结后元素描述符是
 * `writable:false / configurable:false`，于是合法产出被判非法 → 整页降成 `unavailable`，连事件
 * 一起消失。冻结表示「这份数据不许再改」，与我们关心的事（是不是数据属性、有没有额外键、长度
 * 对不对）无关。`'value' in descriptor` 已经排除了 getter/setter；再判可写性只是把读侧自己的
 * 冻结数据挡在外面。
 */
function safeArray<T>(value: unknown, item: (value: unknown) => value is T): value is readonly T[] {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false
    const keys = Reflect.ownKeys(value)
    if (!keys.includes('length') || keys.some(key => key !== 'length' && (typeof key !== 'string' || !/^\d+$/.test(key)))) return false
    const length = value.length
    if (keys.length !== length + 1) return false
    for (let index = 0; index < length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable || !item(descriptor.value)) return false
    }
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length')
    return Boolean(lengthDescriptor && 'value' in lengthDescriptor && lengthDescriptor.value === length)
  } catch { return false }
}
/**
 * 页面可选字段（休市标记 / 期权规模）校验要用的原语，从本文件的 policy 取一次。
 * 校验器本身在 `marketCalendarPageFieldContracts`，**不反向 import 本文件**——避免契约循环。
 */
const pageFieldPrimitives: MarketCalendarPageFieldPrimitives = Object.freeze({
  exact: marketExact, instant: marketInstant, safeArray, text,
  dayNotes: Object.freeze({
    states: marketCalendarPublicPolicy.dayNotesStates as readonly string[],
    exchange: marketCalendarPublicPolicy.dayNoteExchange,
    country: marketCalendarPublicPolicy.dayNoteCountry,
    localTimePattern: marketCalendarPublicPolicy.dayNoteLocalTimePattern,
    maximum: marketCalendarPublicPolicy.maximumDayNotes
  }),
  optionsExpiry: Object.freeze({
    states: marketCalendarPublicPolicy.optionsExpiryStates as readonly string[],
    maximum: marketCalendarPublicPolicy.maximumOptionsExpiryEntries
  })
})

export function isMarketCalendarPage(value: unknown, query: MarketCalendarQuery): value is MarketCalendarPage {
  if (marketExact(value, ['state', 'failureCode']) && value.state === 'unavailable') return value.failureCode === 'input-invalid' || value.failureCode === 'query-unavailable'
  if (!isDayNotesStateForPage(value, query.month, pageFieldPrimitives)) return false
  if (!isOptionsExpiryForPage(value, query.month, pageFieldPrimitives)) return false
  return marketExact(value, ['state', 'month', 'locale', 'asOf', 'events', 'sources'], ['nextCursor', 'dataStartDate', 'dayNotes', 'dayNotesState', 'optionsExpiry']) && value.state === 'available' &&
    (!Object.hasOwn(value, 'dataStartDate') || value.dataStartDate === null || typeof value.dataStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.dataStartDate)) &&
    value.month === query.month && value.locale === query.locale && value.asOf === query.asOf &&
    safeArray(value.events, isMarketCalendarEvent) && value.events.length <= marketCalendarPublicPolicy.maximumEvents && value.events.every(item =>
      isMarketCalendarEvent(item) && item.sourceObservedAt <= query.asOf && item.scheduledAt.startsWith(query.month + '-')) &&
    safeArray(value.sources, source) && value.sources.length === marketCalendarPublicPolicy.kinds.length && value.sources.every((item, i) =>
      source(item) && item.eventType === marketCalendarPublicPolicy.kinds[i] && (!item.sourceObservedAt || item.sourceObservedAt <= query.asOf) &&
      (!item.latestAttempt || item.latestAttempt.attemptedAt <= query.asOf)) &&
    (!Object.hasOwn(value, 'nextCursor') || typeof value.nextCursor === 'string' && marketCalendarPublicPolicy.opaquePattern.test(value.nextCursor)) &&
    new TextEncoder().encode(JSON.stringify(value)).length <= marketCalendarPublicPolicy.pageBytes
}
export function isMarketCalendarRefreshResult(value: unknown): value is MarketCalendarRefreshResult {
  return marketExact(value, ['state', 'sources'], ['failureCode']) && ['completed', 'partial', 'unavailable'].includes(value.state as string) &&
    safeArray(value.sources, source) && (value.sources.length === 0 && value.state === 'unavailable' ||
      value.sources.length === marketCalendarPublicPolicy.kinds.length && value.sources.every((item, i) => source(item) && item.eventType === marketCalendarPublicPolicy.kinds[i])) &&
    (!Object.hasOwn(value, 'failureCode') || marketCalendarPublicPolicy.refreshFailures.includes(value.failureCode as never))
}

export function isMarketCalendarFreshness(value: unknown): value is MarketCalendarFreshness {
  if (marketExact(value, ['state', 'failureCode']) && value.state === 'unavailable') return value.failureCode === 'query-unavailable'
  if (!marketExact(value, ['state', 'asOf', 'lastCollectedAt', 'sources'], ['writeFailure'])
    || value.state !== 'available') return false
  if (!marketInstant(value.asOf)) return false
  if (value.writeFailure !== undefined && !isMarketCalendarWriteFailureView(value.writeFailure)) return false
  if (value.lastCollectedAt !== null && !marketInstant(value.lastCollectedAt)) return false
  if (!safeArray(value.sources, sourceFreshness)) return false
  /**
   * 新鲜度报的是**采集描述符**（当下在采的那三条）。校验同时接受切换前那三个 feed id：
   * 读侧已改成报描述符，但**旧测试夹具与在途版本**仍可能给旧 id——校验的职责是「id 认识、
   * 数量对齐」，不是替读侧决定用哪套。两边都只允许「已知 id」，长度必须是三类事件那三条。
   */
  const knownSourceIds = [...marketCalendarPublicPolicy.collectionFeeds, ...marketCalendarPublicPolicy.feedByKind]
  return value.sources.length === marketCalendarPublicPolicy.collectionFeeds.length &&
    value.sources.every((item) => (knownSourceIds as readonly string[]).includes(item.descriptorId)) &&
    value.sources.every(item => item.lastCollectedAt === null || item.lastCollectedAt <= (value.asOf as string))
}
function sourceFreshness(value: unknown): value is MarketCalendarCollectionFreshness {
  return marketExact(value, ['descriptorId', 'lastCollectedAt'], ['latestAttempt']) &&
    typeof value.descriptorId === 'string' &&
      ([...marketCalendarPublicPolicy.collectionFeeds, ...marketCalendarPublicPolicy.feedByKind] as readonly string[]).includes(value.descriptorId) &&
    (value.lastCollectedAt === null || marketInstant(value.lastCollectedAt)) &&
    (!Object.hasOwn(value, 'latestAttempt') || refreshAttempt(value.latestAttempt))
}

export function isMarketCalendarRefreshNowResult(value: unknown): value is MarketCalendarRefreshNowResult {
  if (marketExact(value, ['state']) && value.state === 'unchanged') return true
  if (marketExact(value, ['state', 'sources']) && value.state === 'collected') {
    return Array.isArray(value.sources) && value.sources.length > 0 &&
      value.sources.every(item => typeof item === 'string' && (marketCalendarPublicPolicy.collectionFeeds as readonly string[]).includes(item))
  }
  if (marketExact(value, ['state', 'timeoutMs']) && value.state === 'timeout') {
    return value.timeoutMs === marketCalendarPublicPolicy.refreshNow.defaultTimeoutMs ||
      (typeof value.timeoutMs === 'number' && Number.isSafeInteger(value.timeoutMs) &&
        value.timeoutMs >= marketCalendarPublicPolicy.refreshNow.minimumTimeoutMs &&
        value.timeoutMs <= marketCalendarPublicPolicy.refreshNow.maximumTimeoutMs)
  }
  return marketExact(value, ['state', 'failureCode']) && value.state === 'failed' &&
    typeof value.failureCode === 'string' && value.failureCode.length > 0 && value.failureCode.length <= 64
}
