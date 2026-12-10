import type { DatabaseSync } from 'node:sqlite'

import { MACRO_INDICATOR_RETIRED_METRIC_KEYS } from './macroIndicatorCardGroups'
import { displayValueFromJson, valueObjectFromJson } from './marketCalendarValueEncoding'
import { narwhalSourcePolicy } from '../application/narwhalSourcePolicy'
import {
  backfillSourceProfiles, type ObservationRow, type StandardBackfillProviderId
} from './marketCalendarBackfillSourceProfiles'
import { derivePublishWindows } from './marketCalendarPublishWindow'
import { calendarNumericJsonFromSourceValues } from './marketCalendarNumericParse'
import { calendarNumericUnitHintForMetricKey } from './marketCalendarNumericUnits'
import { periodFromSourceTitle } from './marketCalendarSourcePeriodFromTitle'
import { describeCalendarWriteError } from './marketCalendarWriteErrorText'
import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import type { CalendarStandardWriteLayer, CalendarStandardWriterId } from './calendarStandardWriteLayer'
import type { MacroCalendarProviderId } from './macroCalendarContracts'
import { routeStandardRelease } from './marketCalendarStandardRowRouting'
import { supersededStandardCodeOf } from './marketCalendarSameConceptCodes'
import { parkSupersededSameConceptObservation } from './marketCalendarSameConceptParking'
import { calendarStandardTablePolicy, ensureCalendarStandardTables, recordCalendarUnmapped,
  type CalendarUnmappedReason } from './marketCalendarStandardTable'

/**
 * **从观测表回填标准表**（一次性，可重复跑）。
 *
 * 为什么需要：标准表只靠采集过程双写填进去，而 sweep 是**前向 30 天**、tick 只覆盖今天——
 * 过去的日期跑多少轮都不会进表，读者往前翻会看到一片空白，而且**分不清「那天没有发布」
 * 和「我们没回填」**。数据源就是已有观测表（narwhal 那一批），不重新采集、不重新解析。
 *
 * 四条边界：
 * 1. **分流只有一处**：每条发布都问 `routeStandardRelease`——指标行 / 事件码行 / 源内身份行 /
 *    算不出身份。回填自己**不许再判一遍「这类怎么落」**：第一版只写了指标行，事件型 79 条
 *    静默消失，读者看到的是一段空日历。
 * 2. **幂等**：三类都走同一个写入端（按身份 upsert + 发布 id 台账），跑两次不新增。
 * 3. **算不出身份的不吞**：落 `unmapped` 并带原因，和采集时的规矩一致。
 * 4. **dry-run 只读**：`write: false` 时一个字节都不写，连建表都不做（库以只读方式打开）。
 */
/**
 * 回填能读的两种观测表。**旧源的 provider id 只在这里出现一次**：它是那张表里的真值，
 * 用来选身份解码器，不参与读侧的任何分支。
 */
/**
 * **重放用「当前」映射，不用观测行当年的口径**（架构师 2026-11-14）。
 *
 * 观测行是旧码时代的产物：PCE 两个未季调变体（`US.PCE.NSA.YOY`、`US.CORE_PCE.NSA.YOY`）
 * 已经降级、没有源；按当年口径重放会再造一批 NSA 行，跟刚降级的码打对台。所以落表前过这一步：
 * 有当前对应码就换成它，没有就不写、记 `unmapped`（不顺手把旧码写回去）。
 */
const currentMetricKeyByRetiredKey: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(MACRO_INDICATOR_RETIRED_METRIC_KEYS.map((row) => [row.retiredMetricKey, row.currentMetricKey]))
)

export type StandardBackfillReport = Readonly<{
  observations: number
  /** 去重后的发布数：同一个发布可能有多条观测（每个 measure 一条、按批次重复）。 */
  releases: number
  indicator: number
  event: number
  source: number
  unmapped: Readonly<{ 'bad-identity': number; 'unknown-measure': number; 'period-unresolved': number }>
  skipped: number
  /** 同一个身份已经由**别的来源**写过（新源优先）：这些行不覆盖、不新增。 */
  skippedExisting: number
  /**
   * 旧源里**没有国家码**的行（各国央行讲话等，实测 1484 条）：没有国家就没有身份，
   * 也不许给它编一个（编一个就把它们挂到美国日历上）。它们不是坏数据，只是这条重放装不下。
   */
  /** 缺国家、已落进未映射表的行（原因 `missing-country`）：它们不进日历，但**不再消失**。 */
  unmappedMissingCountry: number
  /** 同一概念只留一个码挡下的行（未季调那支停靠进「未入标准表」）：计数必须看得见。 */
  supersededSameConcept: number
  /** 真正交给写入端的行数；dry-run 时恒为 0（没有写）。 */
  written: number
  /**
   * **源自报期次与声明规则不一致的次数**（按指标身份计，不丢行、不静默）。
   *
   * 期次以源自报为准（消费者信贷这类滞后两个月的序列，标题里写着 `(Sep)` 才是事实，
   * 「发布的上一月」只是源没给期次时的兜底）。但**兜底与事实不一致要看得见**：
   * 哪天某个源头真把期次标错，这里会涨，而不是等人翻日志。
   */
  periodRuleConflicts: number
  /** 不一致的指标身份（去重，最多 10 个，给日志用）。 */
  periodRuleConflictIdentities: readonly string[]
  /**
   * **展示串在、但解析不出的值的个数**（`unparsed`，方案 §3.2）：这是**我们的问题**、要按轮计数。
   * 一行三个值分别计（半截行也看得见）；与「来源未给出」分开——前者是解析没接住，后者是源就没给。
   */
  numericUnparsed: number
}>

// 值编码的解释只有一处（`marketCalendarValueEncoding`）：这里不再各写一份。
const displayOf = (json: string | null): string | undefined => displayValueFromJson(json)

/**
 * 工作清单按「同一发布、同一原因」只记一次。
 *
 * `unmapped` 表的主键带 `detected_at`（采集日志：每次看到都该留一行），而回填是**重放**——
 * 每跑一次就用新时间戳再记一遍，跑两次就是两份，`跑两次一致` 这句话就不成立。判据不靠时间戳兜，
 * 而是先问「这条发布这个原因记过没有」：记过就不写，第一次照常留当初的时刻。
 */
function recordUnmappedOnce(database: DatabaseSync, input: Readonly<{ providerId: string
  sourceKey: string; detectedAt: string; rawJson: string; reason: CalendarUnmappedReason }>): void {
  const existing = database.prepare('select 1 from mi_calendar_unmapped where provider_id = ? and source_key = ? and reason = ? limit 1')
    .get(input.providerId, input.sourceKey, input.reason)
  if (existing !== undefined) return
  recordCalendarUnmapped(database, input)
}

/**
 * 已退役的码：有码名、有组，但没有源、不进格子；重放不许再制造它们。
 *
 * **从退役表派生**（2026-11-14）：原来这里手抄两条，和 `currentMetricKeyByRetiredKey` 各抄一份，
 * 加一个退役码要改两处——正是今晚「换码漏一处」那个形状。
 */
const retiredMetricKeys: readonly string[] = Object.freeze(
  MACRO_INDICATOR_RETIRED_METRIC_KEYS.map((row) => row.retiredMetricKey)
)
const isRetiredMetricKey = (metricKey: string): boolean => retiredMetricKeys.includes(metricKey)

/** 来源 id 的闭集在抽离模块里（`marketCalendarBackfillSourceProfiles`），这里原样转出去。 */
export type { StandardBackfillProviderId }

/**
 * 写库失败 → 健康记录 + 一行日志（用户 2026-11-19）。**两个写入点都走这一处**：
 * 逐字复制到第二个调用点，迟早出现「一处漏码、一处漏 streak」。
 */
export function reportWriteFailure(
  writeLayer: Pick<CalendarStandardWriteLayer, 'recordAttempt'> | undefined,
  log: ((level: 'warn', event: string, fields?: Record<string, unknown>) => void) | undefined,
  providerId: string,
  counts: Readonly<{ failed: number; firstErrorCode?: 'standard-write-failed' | 'value-shape-rejected'
    firstErrorMessage?: string }>,
  at: string
): boolean {
  /**
   * **成功也记一笔**（用户 2026-11-19）：写入成功本身就是「这个写入方存在」的证据，
   * 而且保证将来失败时有地方落——今天 3222/3321 行失败只打日志，根因就是只在失败时找记录。
   */
  const writerId = isCalendarHealthProviderId(providerId) ? providerId : undefined
  if (writerId === undefined) return false
  const failed = counts.failed > 0 && counts.firstErrorCode !== undefined
  writeLayer?.recordAttempt({ writerId, at,
    outcome: failed
      ? { state: 'failed', failedRows: counts.failed, firstErrorCode: counts.firstErrorCode! }
      : { state: 'succeeded' } })
  if (failed) {
    log?.('warn', 'macro-calendar.standard.write-failed',
      { providerId, failedRows: counts.failed, firstErrorCode: counts.firstErrorCode,
        ...(counts.firstErrorMessage === undefined ? {} : { firstErrorMessage: describeCalendarWriteError(counts.firstErrorMessage) }),
        recorded: writeLayer !== undefined })
  }
  return failed
}

const isCalendarHealthProviderId = (value: string): value is MacroCalendarProviderId =>
  value === 'macro-calendar-fed' || value === 'macro-calendar-bls'
  || value === 'macro-calendar-bea' || value === '0xrouter'

/**
 * 旧源重放的三条规矩（Chief 2026-11-14）：来源照实写旧源的 provider id（界面显示「未标来源」，
 * 不出现品牌名）、**新源写过的身份不覆盖**、备份后跑两遍必须一致。
 */
export function backfillStandardRowsFromObservations(database: DatabaseSync, input?: Readonly<{
  providerId?: StandardBackfillProviderId
  observedAt?: string
  /** `false` = dry-run：只报数，不写库（也不建表）。 */
  write?: boolean
  /**
   * 来源健康记录（用户 2026-11-19）：**只用来记「写库失败」**，不改 `status`。
   * 不传就不记（离线脚本、用例不需要）。
   */
  /** 写入层（用户 2026-11-19）：成功与失败都记一笔，与采集健康正交。 */
  writeLayer?: Pick<CalendarStandardWriteLayer, 'recordAttempt'>
  log?: (level: 'warn', event: string, fields?: Record<string, unknown>) => void
  /**
   * **水位线**（Chief 2026-11-29）：只处理观测时刻严格晚于它的那些观测。
   *
   * 为什么必须有：采集回调每 5 秒触发一次，而回填是从观测表重新规划整张标准表——
   * 没有这条，每一轮都把近 3900 行原样重写一遍（真库 790 轮、每轮 written ≈3890，
   * 启动首帧被拖到 3.9 分钟）。给了它并且没有新观测时，`written` 就是 0。
   */
  sinceLastSeenAt?: string
}>): StandardBackfillReport {
  const providerId = input?.providerId ?? narwhalSourcePolicy.providerId
  const profile = backfillSourceProfiles[providerId]
  const write = input?.write ?? true
  if (write) ensureCalendarStandardTables(database)
  const exists = database.prepare("select 1 from sqlite_master where type = 'table' and name = 'mi_macro_calendar_market_event_observations'").get()
  if (exists === undefined) {
    return { observations: 0, releases: 0, indicator: 0, event: 0, source: 0,
      unmapped: { 'bad-identity': 0, 'unknown-measure': 0, 'period-unresolved': 0 }, skipped: 0, skippedExisting: 0,
      unmappedMissingCountry: 0, supersededSameConcept: 0, written: 0,
      periodRuleConflicts: 0, periodRuleConflictIdentities: [], numericUnparsed: 0 }
  }
  // 同一个发布可能有多条观测（每个 measure 一条，按采集批次重复出现）：按**最新一条**取，
  // 再用发布 id 去重——回填只关心「这次发布最后是什么样」。
  const rows = database.prepare(`select source_event_id, market_fact_key, display_name, country_code,
    indicator_id, event_kind,
    scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json, importance,
    measure_keys_json, last_seen_at
    from mi_macro_calendar_market_event_observations
    where provider_id = ?
      ${input?.sinceLastSeenAt === undefined ? '' : 'and coalesce(last_seen_at, \'\') > ?'}
    order by source_event_id, coalesce(last_seen_at, '') asc`).all(
    ...(input?.sinceLastSeenAt === undefined ? [providerId] : [providerId, input.sinceLastSeenAt])) as unknown as ObservationRow[]
  const latest = new Map<string, ObservationRow>()
  for (const row of rows) latest.set(String(row.source_event_id), row)
  // 发布窗口从该来源的历史发布日现算（不手写）：只旧源那张表有可用的 indicator_id。
  // 窗口按 indicator_id（源自己的稳定 id）现算；没有 indicator_id 的来源拿不到窗口，按声明规则走。
  const publishWindows = derivePublishWindows(database)
  const observedAt = input?.observedAt ?? new Date().toISOString()
  let indicator = 0
  let event = 0
  let source = 0
  let badIdentity = 0
  let unmappedNoCurrentKey = 0
  let skipped = 0
  let skippedExisting = 0
  let unmappedMissingCountry = 0
  let unmappedMissingPeriod = 0
  /** 同一概念只留一个码：这一轮被挡在标准表外面的未季调观测数（不丢，落未入标准表）。 */
  let supersededSameConcept = 0
  let numericUnparsed = 0
  let periodRuleConflicts = 0
  const periodRuleConflictIdentities = new Set<string>()
  const standardRows: Record<string, unknown>[] = []
  /**
   * **这条源内发布已经写下的正常期次**（只用于「写侧算不出期次」时的沿用，见下面的 source 分支）。
   * 一条 SQL 只准备一次：回填一轮几千行，逐行 prepare 是白开销。
   */
  const standardTableExists = database.prepare("select 1 from sqlite_master where type = 'table' and name = ?")
    .get(calendarStandardTablePolicy.eventsTable) !== undefined
  const storedSourcePeriodOf = standardTableExists
    ? database.prepare(`select period_key from ${calendarStandardTablePolicy.eventsTable}
      where source_provider_id = ? and source_event_id = ? and period_key not like 'unknown:%'
      order by period_key limit 1`)
    : undefined
  for (const row of latest.values()) {
    // 身份解码按来源：新源从 `market_fact_key` 里解，旧源从 `indicator_id` 查身份表再算期间。
    // 这是「怎么读这个来源的身份」，不是「这类怎么落」——分流仍然只有 `routeStandardRelease` 一处。
    const identity = profile.readIdentity(row, publishWindows)
    const parts = identity?.split('|') ?? []
    /**
     * 新源的身份就在 `market_fact_key` 里：解不出＝这条发布算不出身份，记工作清单。
     * 旧源不同：**多数行本来就没有可映射的指标**（讲话、会议、没登记过的小指标），那不是坏数据，
     * 走源内身份照样显示——`indicator_id` 解不出只说明「没有共同身份」，不是「身份坏了」。
     */
    if (identity === undefined && profile.identityRequired) {
      badIdentity += 1
      if (write) {
        recordUnmappedOnce(database, { providerId, sourceKey: String(row.source_event_id),
          detectedAt: observedAt, rawJson: JSON.stringify({ name: row.display_name ?? '' }), reason: 'bad-identity' })
      }
      continue
    }
    const [countryCode, decodedMetricKey, periodKey] = (identity === undefined
      ? [String(row.country_code ?? ''), '', ''] : parts) as [string, string, string]
    // 当前映射：已退役的码换到它现在的对应码；没有对应码就不写（绝不把旧码写回去）。
    const metricKey = decodedMetricKey === '' ? ''
      : currentMetricKeyByRetiredKey[decodedMetricKey] ?? decodedMetricKey
    const retiredWithoutCurrentKey = decodedMetricKey !== ''
      && currentMetricKeyByRetiredKey[decodedMetricKey] === undefined
      && isRetiredMetricKey(decodedMetricKey)
    if (retiredWithoutCurrentKey) {
      unmappedNoCurrentKey += 1
      if (write) {
        recordUnmappedOnce(database, { providerId, sourceKey: String(row.source_event_id),
          detectedAt: observedAt, rawJson: JSON.stringify({ metricKey: decodedMetricKey }), reason: 'unknown-measure' })
      }
      continue
    }
    if (countryCode === '') {
      // 没有国家码：没有身份可言，也不编一个——但**不许静默跳过**（用户 2026-11-16）：
      // 落进未映射表，原因 `missing-country`。它是「筛掉了」，不是「没有这次发布」。
      unmappedMissingCountry += 1
      if (write) {
        recordUnmappedOnce(database, { providerId, sourceKey: String(row.source_event_id),
          detectedAt: observedAt, reason: 'missing-country' as CalendarUnmappedReason,
          rawJson: JSON.stringify({
            name: row.display_name ?? '', eventKind: row.event_kind ?? '',
            scheduledDate: row.scheduled_date ?? '', scheduledAt: row.scheduled_at ?? '',
            indicatorId: row.indicator_id ?? ''
          }) })
      }
      continue
    }
    if (identity !== undefined && parts.length !== 3) {
      badIdentity += 1
      if (write) {
        recordUnmappedOnce(database, { providerId, sourceKey: String(row.source_event_id),
          detectedAt: observedAt, rawJson: JSON.stringify({ name: row.display_name ?? '' }), reason: 'bad-identity' })
      }
      continue
    }
    const scheduledDate = String(row.scheduled_date ?? '')
    // 空串不许带进标准表（2026-12-10 缺陷）：没有时刻在上游就是一个值，写入口另有归一。
    const scheduledAt = typeof row.scheduled_at === 'string' && row.scheduled_at.trim() !== '' ? row.scheduled_at.trim() : undefined
    const sourceName = String(row.display_name ?? '')
    /**
     * **源自报期次优先**（PRD R38 §3.1）：源标题写了 `(Sep)` / `(Q3)` / `11月` 就用它，
     * 反推只在源没给期次时生效。
     *
     * **没有做「与声明冲突 → unknown」**：按真库既有事实，声明的 `month` 规则只是「发布的上一月」
     * 这个粗兜底，滞后两个月发布的序列（消费者信贷：9 月数据在 11-06 发）每一条都会与它「冲突」，
     * 照那句实现会把这类行整批丢进未映射（既有用例 `期次从标题解：消费信贷那条真期次是 2026-09`
     * 就是钉这个的）。源自报的期次是**源的事实**，规则只是兜底——冲突留给产品再判，这里先按源。
     */
    const titlePeriod = periodFromSourceTitle(sourceName, scheduledDate)?.periodKey
    if (titlePeriod !== undefined && periodKey !== '' && titlePeriod !== periodKey) {
      periodRuleConflicts += 1
      if (periodRuleConflictIdentities.size < 10) periodRuleConflictIdentities.add(metricKey !== '' ? metricKey : sourceName)
    }
    const resolvedPeriod = titlePeriod ?? periodKey
    /**
     * **fail-closed：有码、但没有期次，不写 `unknown:` 空壳行**（用户 2026-11-19）。
     *
     * 写进去的每一轮都会被启动规范化当成「期次没解开」再清一次，而读者看到的是「有这一期，
     * 却不知道是哪一期」。改成落未映射、原因 `period-unresolved`（闭集里已有：已映射、
     * 源未给统计期），下次采集就有据可查，也不会再长。
     */
    if (identity !== undefined && metricKey !== '' && resolvedPeriod === '') {
      unmappedMissingPeriod += 1
      if (write) {
        recordUnmappedOnce(database, {
          providerId, sourceKey: String(row.source_event_id), detectedAt: observedAt,
          reason: 'period-unresolved',
          rawJson: JSON.stringify({ metricKey, name: sourceName, scheduledDate })
        })
      }
      continue
    }
    /**
     * **同一概念只留一个码**：未季调那支不进标准表，改停靠进「未入标准表」并带上原始值。
     * 判据在 `marketCalendarSameConceptCodes`，为什么必须在写入路径上问一次也写在那里。
     */
    const supersededBy = metricKey === '' ? undefined : supersededStandardCodeOf(metricKey)
    if (supersededBy !== undefined) {
      supersededSameConcept += 1
      if (write) {
        parkSupersededSameConceptObservation(database, {
          providerId, sourceKey: String(row.source_event_id), observedAt,
          metricKey, supersededBy, name: sourceName, scheduledDate,
          ...(scheduledAt === undefined ? {} : { scheduledAt }),
          ...(row.indicator_id === null || String(row.indicator_id).trim() === ''
            ? {} : { indicatorId: String(row.indicator_id) }),
          values: {
            previous: displayOf(row.provider_previous_json),
            consensus: displayOf(row.consensus_json),
            actual: displayOf(row.provider_actual_json)
          }
        })
      }
      continue
    }
    // **分流只有这一处**：实时写入与回填问同一个函数。
    const route = routeStandardRelease({ hasPeriod: periodKey.length > 0,
      hasValues: profile.hasValues(row), sourceName })
    if (route.kind === 'unmapped') {
      badIdentity += 1
      if (write) {
        recordUnmappedOnce(database, { providerId, sourceKey: String(row.source_event_id),
          detectedAt: observedAt, rawJson: JSON.stringify({ name: sourceName }), reason: route.reason })
      }
      continue
    }
    // 事件型身份到分钟，没有时刻就落不了；其余两类至少要有日期。
    if (scheduledDate === '' || (route.kind !== 'indicator' && scheduledAt === undefined)) {
      skipped += 1
      continue
    }
    // 同一个身份已经由**别的来源**写过（新源自带值）：旧源只补历史，不许覆盖。
    if (profile.skipIdentitiesOwnedByOthers) {
      const existing = database.prepare(`select source_provider_id as p from mi_calendar_events
        where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ? limit 1`)
        .get(countryCode, route.kind === 'event' ? route.metricKey : metricKey, route.kind === 'event' ? scheduledAt!.slice(0, 16) : periodKey, scheduledDate) as
        { p: string } | undefined
      if (existing !== undefined && existing.p !== providerId) { skippedExisting += 1; continue }
    }
    /**
     * **N2：数值在适配器里解，写入口不解析。**
     *
     * 观测表那三列存的是整个值对象，可能自带 `numericValue`——源给了数就用源的数（事实），
     * 没有才解析展示串。单位按该码的**量纲**补：旧源周度/月度序列的展示串常常没有百分号。
     */
    const numericHint = calendarNumericUnitHintForMetricKey(metricKey)
    const numeric = profile.parseNumeric === true
      ? calendarNumericJsonFromSourceValues({
        actual: valueObjectFromJson(row.provider_actual_json),
        previous: valueObjectFromJson(row.provider_previous_json),
        consensus: valueObjectFromJson(row.consensus_json)
      }, numericHint === undefined ? undefined : { unit: numericHint })
      : undefined
    // 按**值**计：一行三个值分别计，半截行（actual 解不出、previous 解出了）也看得见。
    if (numeric !== undefined) numericUnparsed += numeric.unparsedFields
    const shared = {
      countryCode,
      scheduledDate,
      sourceEventId: String(row.source_event_id),
      ...(numeric === undefined ? {} : { numericJson: numeric.json }),
      // **源的稳定指标 id**（0.4.5 #14）：数组身份第一段是「每次发布一个新 id」，不能用来登记名字；
      // 稳定的是观测表这一列。写进标准表后，显示名才能按它去登记表查。
      ...(row.indicator_id === null || String(row.indicator_id).trim() === ''
        ? {} : { seriesId: String(row.indicator_id) }),
      // 观测表里本来就知道「这是什么」：原样写进标准表（类型闭集之外的写法就不写，读完退前缀）。
      ...(['economic-indicator', 'financial-event', 'central-bank-activity'].includes(String(row.event_kind))
        ? { eventType: String(row.event_kind) as 'economic-indicator' | 'financial-event' | 'central-bank-activity' }
        : {}),
      // **数据自身的观测时刻**＝来源最后一次说它是什么时候的（`last_seen_at`），不是我们写入的时刻。
      // 覆盖判定按它比，否则三天前的数据在今天写入会赢，把官方刚写的值盖回旧的。
      ...(row.last_seen_at === null || row.last_seen_at === '' ? {} : { dataObservedAt: row.last_seen_at }),
      ...(scheduledAt === undefined ? {} : { scheduledAt }),
      timePrecision: scheduledAt === undefined || scheduledAt.endsWith('T00:00:00.000Z') ? 'date' as const : 'minute' as const,
      ...(displayOf(row.provider_previous_json) === undefined
        ? {} : { previous: displayOf(row.provider_previous_json)! }),
      ...(displayOf(row.consensus_json) === undefined ? {} : { consensus: displayOf(row.consensus_json)! }),
      ...(displayOf(row.provider_actual_json) === undefined ? {} : { actual: displayOf(row.provider_actual_json)! }),
      // 观测表那列是 `not null`：Narwhal 没有重要性字段，填的是占位值，不当事实复制。
      ...(row.importance === null || !profile.importanceIsFact ? {}
        : { importance: row.importance as 'high' | 'medium' | 'low' })
    }
    if (route.kind === 'event') {
      // 事件型身份是（国家, `evt.*` 码, 到分钟）：period 用时刻本身，不借用指标期间。
      standardRows.push({ ...shared, metricKey: route.metricKey, periodKey: scheduledAt!.slice(0, 16) })
      event += 1
      continue
    }
    if (route.kind === 'source') {
      // 源内身份：源里确实有这次发布，只是还没有标准码——照样进日历，不跨源合并。
      // 身份用**源自己的发布 id**；解出了标准码的那一档保留码（它确实指向某个指标）。
      const sourceIdentity = identity === undefined ? String(row.source_event_id) : metricKey
      /**
       * 算不出标准码的那一档**也没有期次**，于是这里原来拿发布时刻顶（`2026-11-16T13:30`）。
       * 那是同一类错，只是换了个分支：读者看到的「期次」是那一刻几点发的，不是这一期是什么。
       * 现在与有码那一档同一条规则——标题解得出来就用，解不出就记明确缺失
       * （`unknown:<source_event_id>`，每行唯一，不会与他行同期）。
       *
       * **事件行是例外，它的期次是「活动当天」**（Chief 2026-11-24 批，#85）：与启动规范化第 2 步
       * 同一条规则。不这么写，中文名的讲话/央行事件每轮都被写成 `unknown:<源内 id>`，而规范化按
       * `event_type` 把它解成活动当天——两侧期次不同 → 主键不同 → **每轮新建一行、下次启动再并掉**
       * （真库实测每轮约 388 行）。事件的身份里本来就没有「统计期」，只有「哪一天发生」。
       */
      const eventKind = String(row.event_kind ?? '')
      const eventDayPeriod = scheduledDate !== ''
        && (eventKind === 'central-bank-activity' || eventKind === 'financial-event')
        ? scheduledDate.slice(0, 10) : undefined
      /**
       * **这一条源内发布已经有一行正常期次时，沿用它**（Chief 2026-11-24 批 #85 的另一半）。
       *
       * 有些行的期次只有启动迁移解得出来（按身份重算那一批，例如 `联邦基金基准利率` 那条
       * 落在 `2026-09`）。写侧算不出就去写 `unknown:`，主键差一期 → 又插一行、下次启动再并掉。
       * 只在**算不出期次**时才问已有行：源改了期次就该按新的写，让规范化去处理两行。
       */
      const storedSourcePeriod = (): string | undefined => {
        const stored = storedSourcePeriodOf?.get(providerId, String(row.source_event_id)) as
          { period_key: string } | undefined
        return stored === undefined ? undefined : String(stored.period_key)
      }
      const sourcePeriod = identity === undefined
        ? (titlePeriod ?? eventDayPeriod ?? storedSourcePeriod() ?? `unknown:${String(row.source_event_id)}`)
        : (resolvedPeriod !== '' ? resolvedPeriod
          : (eventDayPeriod ?? storedSourcePeriod() ?? `unknown:${String(row.source_event_id)}`))
      standardRows.push({ ...shared, metricKey: sourceIdentity, periodKey: sourcePeriod,
        identityKind: 'source' as const, ...(sourceName === '' ? {} : { sourceLabel: sourceName }) })
      source += 1
      continue
    }
    standardRows.push({ ...shared, metricKey, periodKey: resolvedPeriod })
    indicator += 1
  }
  let written = 0
  if (write && standardRows.length > 0) {
    const counts = dualWriteMeasureRows(database, { providerId, parserVersion: 'backfill-from-observations-v1',
      observedAt, rows: standardRows as never })
    written = counts.written
    reportWriteFailure(input?.writeLayer, input?.log, providerId, counts, observedAt)
  }
  return { observations: rows.length, releases: latest.size, indicator, event, source,
    unmapped: { 'bad-identity': badIdentity, 'unknown-measure': unmappedNoCurrentKey,
      'period-unresolved': unmappedMissingPeriod },
    skipped, skippedExisting, unmappedMissingCountry, supersededSameConcept, written,
    periodRuleConflicts, periodRuleConflictIdentities: [...periodRuleConflictIdentities],
    numericUnparsed }
}

/**
 * 这家源在观测表里的**最新观测时刻**（`max(last_seen_at)`）；一条观测都没有就是 `undefined`。
 *
 * 水位线只回答「有没有新东西被看到」，不回答「值有没有变」——后者由回填自己的逐字段合并判。
 * 读不到（表不存在）与「没有观测」都返回 `undefined`：调用方据此退回全量跑一次，不猜。
 */
export function readObservationWatermark(database: DatabaseSync, providerId: string): string | undefined {
  try {
    const exists = database.prepare("select 1 from sqlite_master where type = 'table' and name = 'mi_macro_calendar_market_event_observations'").get()
    if (exists === undefined) return undefined
    const row = database.prepare(`select max(last_seen_at) as seen from mi_macro_calendar_market_event_observations
      where provider_id = ?`).get(providerId) as { seen?: string | null } | undefined
    return row?.seen === null || row?.seen === undefined || row.seen === '' ? undefined : row.seen
  } catch { return undefined }
}
