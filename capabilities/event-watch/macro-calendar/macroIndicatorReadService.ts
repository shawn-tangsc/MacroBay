import {
  MACRO_INDICATOR_CARD_KEYS, legacyIndicatorIdsByMetricKey, narwhalMeasuresByMetricKey,
  resolveMacroIndicatorFacts,
  type MacroIndicatorBackupExpectationRejection,
  type MacroIndicatorCardFact, type MacroIndicatorCardGap, type MacroIndicatorCardKey,
  type MacroIndicatorCardRow
} from '@capabilities/event-watch/browser'
import { periodOfLegacy, withBackupExpected } from './macroIndicatorBackupExpectation'
import {
  planMacroIndicatorCardPeriods, type MacroIndicatorCardPeriodPlan, type MacroIndicatorPeriodValue
} from './macroIndicatorCardPeriodGate'
import { applyOfficialYoY, type FredYoYReading } from '@capabilities/event-watch/browser'
import type { MacroCalendarLegacyMetricRow, MacroCalendarRepository } from './macroCalendarRepository'
import { zeroXRouterCanonicalIdentity } from '@capabilities/event-watch/browser'
import { parseSourceNumber } from './macroIndicatorSourceNumber'
import { narwhalMeasureMetricKeys } from '@capabilities/event-watch/browser'
import type { NarwhalReleaseRow, NarwhalReleaseValue } from '@capabilities/event-watch/browser'
import type { MacroIndicatorSurveyConsensus } from './macroIndicatorStandardConsensus'

/**
 * 三张关键指标卡的读数：**按身份取「最新一次已发布」**。
 *
 * 口径全在 `macroIndicatorCardFacts`：这里只把库里那几行原始数据装配成它要的形状，
 * 不另判一次「哪一行算这个指标」——身份来自两张既有映射表（`narwhalMeasureMetricKeys`、
 * `zeroXRouterIndicatorIdentities`），期次来自既有的 `zeroXRouterCanonicalIdentity`。
 */
export type MacroIndicatorReadRepository = Pick<MacroCalendarRepository,
  'readLatestReleaseForMetric' | 'readBackupExpectationRow'>

/**
 * 卡片读数只接受**规范 UTC 毫秒时刻**：别的形状（`2026-11-13` 这种只有日期的）会让
 * `scheduled_at <= asOf` 的边界变成猜的，接口宁可失败，也不把「没读到」画成「本月未发布」。
 */
export const macroIndicatorAsOfPolicy = {
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const

/**
 * 外部读数（装配层注入，读服务里**不碰凭据、不碰网络出口**）：
 * - `readOfficialYoY`：官方序列的同比（FRED，`units=pc1`）；没有映射的指标可以不实现；
 * - `nextReleaseFor`：这个指标在 `asOf` 之后**最近一次排期**（期次 + 发布时刻），没有就返回 `undefined`。
 *   排期只有日历那一处是真的，这里不改写、不缓存、不拿上一期凑；
 * - `readMarketConsensus`：盘口反推的共识，**必须带期次与发布时刻**——查错期次会查到一个
 *   看起来完全正常的盘。
 *
 * 三个都可选：**没注入就当这一档不存在**，不退回猜测。装配处必须显式传，不能靠默认值。
 */
export type MacroMarketConsensusReading =
  | Readonly<{
    state: 'ok'
    value: number
    marketVolume: number
    asOf: string
    /**
     * 这一期盘口的站内页。**必填**：盘口读数成立的前提就是那一场被源核对过，地址是它的副产品；
     * 没有核对过的场次根本读不出数（`no-market`），所以这一格不存在「数有、地址没有」。
     */
    marketUrl: string
  }>
  | Readonly<{ state: 'unavailable'; reason: 'no-market' | 'no-buckets' | 'no-volume' | 'after-release' | 'read-failed' }>

/** 标准表的一行逐期读数：期次 + 值原文 + 那期的发布时刻 + 出处（期次闸按「期次 → 值」用它）。 */
export type MacroIndicatorStandardActual = Readonly<{
  period?: string
  releasedAt: string
  observedAt: string
  providerId: string
  actual: string
}>

export type MacroIndicatorReadDependencies = Readonly<{
  readOfficialYoY?: (metricKey: string) => Promise<FredYoYReading>
  nextReleaseFor?: (metricKey: string, asOf: string) => Readonly<{
    period: string
    releaseAt: string
    /** `date` 时 `releaseAt` 是那天的占位：能算天数，不能倒计时。 */
    timePrecision?: 'minute' | 'date'
  }> | undefined
  /**
   * 同一期同一天多行时的兜底：从标准表取**有 actual 的那几行**（回填进来的旧源行就在那里）。
   *
   * 返回的是**逐期**读数（新到旧）：本期兜底只用最新那行，期次闸要用整条阶梯判断「哪一期四格齐」。
   */
  readStandardActual?: (metricKey: string, asOf: string) => readonly MacroIndicatorStandardActual[]
  readMarketConsensus?: (input: Readonly<{
    metricKey: string
    period: string
    releaseAt: string
    asOf: string
  }>) => Promise<MacroMarketConsensusReading>
  /**
   * 日历标准行上的预期（数据商问卷，或小弟网上回补的共识）。
   * 下一期传 `releaseAt` 定位那一场；本期不传 `releaseAt`，按最新一行取。
   */
  readSurveyConsensus?: (input: Readonly<{
    metricKey: string
    period: string
    asOf: string
    releaseAt?: string
  }>) => MacroIndicatorSurveyConsensus | undefined
  /**
   * 这一格**为什么没有数**（期次层）：还没到（待发布）/ 到了但没有值以及原因（无此数据、未提供）。
   * 只从标准表取；不注入就没有这一档，卡上按原来的「未提供」走，不猜。
   */
  readCardGap?: (metricKey: string, asOf: string) => MacroIndicatorCardGap | undefined
  /**
   * **备源预期不借**的那一条日志（用户 2026-11 拍板：只记不显示）。
   *
   * 写在服务层、每次读记一次——**不许放进渲染层**：卡片每次重绘都会跑，放渲染层会一天刷几千条，
   * 真出问题时反而被淹没。理由用闭集枚举（`MacroIndicatorBackupExpectationRejection`）。
   */
  logBackupExpectationRejection?: (input: Readonly<{
    metricKey: string
    period: string | undefined
    indicatorId: string
    reason: MacroIndicatorBackupExpectationRejection
  }>) => void
}>

export type MacroIndicatorReadService = Readonly<{
  /** 四个指标的事实；`asOf` 不是规范 UTC 时刻就抛——读不到不能画成「本月未发布」。 */
  read: (input: { asOf: string }) => Promise<readonly MacroIndicatorCardFact[]>
}>

export function createMacroIndicatorReadService(
  repository: MacroIndicatorReadRepository,
  dependencies: MacroIndicatorReadDependencies = {}
): MacroIndicatorReadService {
  return {
    async read({ asOf }) {
      if (!macroIndicatorAsOfPolicy.canonicalUtcMillisPattern.test(asOf)) throw new Error('invalid asOf')
      const rows = MACRO_INDICATOR_CARD_KEYS.flatMap((metricKey) => rowsForMetric(repository, metricKey, asOf))
      const facts = resolveMacroIndicatorFacts(rows)
      // 官方序列优先于日历库的读数；读不到就把那一格标成「暂时读不到」，不退回旧值。
      const withOfficial = dependencies.readOfficialYoY === undefined
        ? facts
        : await Promise.all(facts.map(async (fact) => {
          const reading = await dependencies.readOfficialYoY!(fact.metricKey).catch((): FredYoYReading => ({ state: 'unavailable', seriesId: '', reason: 'read-failed' }))
          return applyOfficialYoY(fact, reading)
        }))
      /**
       * 期次层的「为什么没有数」先算：它决定**这一格属于哪一期**。
       *
       * 顺序很重要：先补值再判原因，会把 CPI 2026-10 的「无此数据」用 2026-09 的旧值填掉——
       * 9 月有数是事实，但它不是这一格要显示的那一期。
       */
      const withGap = dependencies.readCardGap === undefined
        ? withOfficial
        : withOfficial.map((fact) => {
          const gap = dependencies.readCardGap!(fact.metricKey, asOf)
          if (gap === undefined) return fact
          /**
           * 缺值原因必须属于**这一格正在显示的那一期**：10 月的「无此数据」写在 9 月的值旁边，
           * 是另一种混期，而且它还会把标准表那一期的值挡在门外（见 `applyStandardActual`）。
           */
          const gapPeriod = gap.missing?.period ?? gap.pending?.period
          if (fact.period !== undefined && gapPeriod !== undefined && gapPeriod !== fact.period) return fact
          return Object.freeze({ ...fact, gap })
        })
      // 标准表逐期读数每个码只查一次：本期兜底与期次闸用的是同一份原始行。
      const standardRowsByKey = dependencies.readStandardActual === undefined
        ? undefined
        : new Map(withGap.map((fact) => [fact.metricKey, dependencies.readStandardActual!(fact.metricKey, asOf)]))
      // 本期值的兜底：标准表里同一天可能有「官方空行 + 旧源有值行」，取有值的那行。
      const withStandard = standardRowsByKey === undefined
        ? withGap
        : withGap.map((fact) => applyStandardActual(fact, standardRowsByKey.get(fact.metricKey) ?? []))
      /**
       * 期次闸：三张卡各自四格同期，凑不齐就整卡退回上一个完整期。**只在这里判一次**——
       * 看板、抽屉、时钟环都走这条读数，别处不许再挑一次期次（架构师 2026-11-25）。
       */
      const ladderByKey = standardRowsByKey === undefined
        ? undefined
        : new Map([...standardRowsByKey].map(([metricKey, rows]) => [metricKey, standardLadder(rows)] as const))
      const withPeriod = ladderByKey === undefined
        ? withStandard
        : applyPeriodPlans(withStandard, planMacroIndicatorCardPeriods({ facts: withStandard, ladder: ladderByKey }), ladderByKey)
      /**
       * **借备源预期**：放在期次闸之后——比的是「卡片最终显示的那个实际值」和它在哪一期，
       * 不是闸门之前的中间值（闸门可能把整卡退回上一期，那时期次也要跟着对）。
       */
      const withBackupExpectation = withPeriod.map((fact) => withBackupExpected({
        fact,
        readRow: (indicatorId, scheduledDate) => repository.readBackupExpectationRow({
          indicatorId, ...(scheduledDate === undefined ? {} : { scheduledDate }), asOf
        }),
        ...(dependencies.logBackupExpectationRejection === undefined
          ? {} : { log: dependencies.logBackupExpectationRejection })
      }))
      /**
       * 本期预期补位：主源/备源都没有时，用标准行上的共识（数据商问卷或小弟回补的那份）。
       * 这一格与主源同属 「已发布」那一期，不会把下一期的预期混进本期。
       */
      const withStandardConsensus = dependencies.readSurveyConsensus === undefined
        ? withBackupExpectation
        : withBackupExpectation.map((fact) => {
          if (fact.consensus !== undefined || fact.period === undefined) return fact
          let survey: MacroIndicatorSurveyConsensus | undefined
          try {
            survey = dependencies.readSurveyConsensus!({ metricKey: fact.metricKey, period: fact.period, asOf })
          } catch { return fact }
          if (survey === undefined) return fact
          return Object.freeze({
            ...fact,
            consensus: Object.freeze({ value: survey.value, provenance: 'source-survey' as const, asOf: survey.asOf })
          })
        })
      return dependencies.nextReleaseFor === undefined
        ? withStandardConsensus
        : await Promise.all(withStandardConsensus.map((fact) => withNextRelease(fact, dependencies, asOf)))
    }
  }
}

/**
 * 下一期：排期 + 那一期的预期。
 *
 * 预期只有一条链（用户 2026-11-14 定）：**盘口 → 数据商 → 不显示**，手填不在这条自动链里。
 * 取舍只在这里做一次，且**有值必然带来源**——同一列里两种来源混着、读者分不出来，比缺一个数更糟。
 *
 * 三种「没有值」分开说：
 * - 没有排期 → 不带 `next`（卡上走「暂无排期」），**不拿上一期凑**；
 * - 没接盘口 → 只带排期；
 * - 没盘：`no-market`；读失败：`unreadable`（卡上说「暂时读不到」）。
 */
async function withNextRelease(
  fact: MacroIndicatorCardFact,
  dependencies: MacroIndicatorReadDependencies,
  asOf: string
): Promise<MacroIndicatorCardFact> {
  // 下一期排期是**补充信息**：这一步失败不该把整卡擦成「读不到」。吞掉异常、这一格就不带 `next`，
  // 卡上显示「暂无排期」——那是如实说没拿到，而不是把整次读取判成失败。
  let next: Readonly<{ period: string; releaseAt: string; timePrecision?: 'minute' | 'date' }> | undefined
  try {
    next = dependencies.nextReleaseFor!(fact.metricKey, asOf)
  } catch {
    return fact
  }
  if (next === undefined) return fact
  const scheduleNext = {
    period: next.period,
    releaseAt: next.releaseAt,
    ...(next.timePrecision === undefined ? {} : { timePrecision: next.timePrecision })
  }
  /**
   * 日历源/小弟回补的共识：与盘口并列（用户 2026-12-25）。盘口在时它是第二个来源；
   * 盘口不在时它直接当主预期——不再出现「有共识却写盘未开」。
   */
  let survey: MacroIndicatorSurveyConsensus | undefined
  try {
    survey = dependencies.readSurveyConsensus?.({ metricKey: fact.metricKey, period: next.period, releaseAt: next.releaseAt, asOf })
  } catch { survey = undefined }
  const surveyExpected = survey === undefined
    ? {} : { surveyExpected: Object.freeze({ value: survey.value, asOf: survey.asOf }) }
  const surveyPrimary = survey === undefined ? undefined : Object.freeze({
    value: survey.value, provenance: 'source-survey' as const, asOf: survey.asOf
  })
  if (dependencies.readMarketConsensus === undefined) {
    return surveyPrimary === undefined
      ? { ...fact, next: scheduleNext }
      : { ...fact, next: { ...scheduleNext, ...surveyExpected, expected: surveyPrimary } }
  }
  let reading: MacroMarketConsensusReading
  try {
    reading = await dependencies.readMarketConsensus({ metricKey: fact.metricKey, ...next, asOf })
  } catch {
    reading = { state: 'unavailable', reason: 'read-failed' }
  }
  if (reading.state === 'ok') {
    return {
      ...fact,
      next: {
        ...scheduleNext,
        ...surveyExpected,
        expected: Object.freeze({
          value: reading.value, provenance: 'market-implied' as const,
          asOf: reading.asOf, marketVolume: reading.marketVolume,
          // 地址只从读数里来：`marketUrl` 是核对过的那一场，这里不改写、不补拼。
          marketUrl: reading.marketUrl
        })
      }
    }
  }
  if (surveyPrimary !== undefined) {
    return { ...fact, next: { ...scheduleNext, ...surveyExpected, expected: surveyPrimary } }
  }
  // 读失败与「没有盘」不能混：前者读者该知道是暂时读不到，后者是这个指标确实没有盘。
  // 「读不到」（请求失败、盘找到了但成交量读不出）与「确实没有盘」必须分开：
  // 前者说「暂时读不到」，后者才是「暂无预期 / 盘未开」。
  const unreadable = reading.reason === 'read-failed' || reading.reason === 'no-volume'
  return { ...fact, next: { ...scheduleNext, expectedState: unreadable ? 'unreadable' : 'no-market' } }
}

/**
 * 用标准表里**有 actual 的那行**补本期值：只在本期确实没值时补，绝不覆盖已有的值。
 * 同一天两行（官方 feed 空行 + 旧源有值行）时，「最新那行」未必是有值的那行——这里按有值取。
 */
function applyStandardActual(
  fact: MacroIndicatorCardFact,
  rows: readonly MacroIndicatorStandardActual[]
): MacroIndicatorCardFact {
  if (fact.state === 'provided' && fact.value !== undefined) return fact
  /**
   * **这一期已经有说法了**（无此数据 / 未提供）：不要拿更早那期的值把它填上。
   * 那是另一期的数——放在这一格会让读者把 9 月的数当成 10 月的。
   */
  if (fact.gap?.missing !== undefined) return fact
  const row = rows.find((entry) => entry.period === undefined || fact.period === undefined || entry.period === fact.period)
  if (row === undefined) return fact
  const value = parseSourceNumber(row.actual)
  if (value === undefined) return fact
  return {
    ...fact,
    state: 'provided',
    value,
    releasedAt: row.releasedAt,
    source: sourceOfStandardActual(row),
    ...(row.period === undefined ? {} : { period: row.period }),
    ...(row.actual.includes('%') ? { unit: 'percent' as const } : {})
  }
}

/**
 * 期次闸的计划落成事实：**只补落后那几格**，已经在这一期的格子原样不动。
 *
 * 补出来的格子是一份**干净的**上一期事实：上一期的共识、较上期、缺值原因都不带过来——
 * 那些都是另一期的说法，跟着换期就变成「9 月的值配 10 月的说明」。
 *
 * 有一格补不上就整组不动（`continue`）：宁可原样显示，也不留半张新半张旧的卡。
 */
function applyPeriodPlans(
  facts: readonly MacroIndicatorCardFact[],
  plans: readonly MacroIndicatorCardPeriodPlan[],
  ladder: ReadonlyMap<string, readonly MacroIndicatorPeriodValue[]>
): readonly MacroIndicatorCardFact[] {
  if (plans.length === 0) return facts
  const replaced = new Map<string, MacroIndicatorCardFact>()
  for (const plan of plans) {
    const filled = plan.fills.map((metricKey) => {
      const row = (ladder.get(metricKey) ?? []).find((entry) => entry.period === plan.period)
      const cell = facts.find((fact) => fact.metricKey === metricKey)
      if (row === undefined || cell === undefined) return undefined
      return Object.freeze({
        metricKey,
        state: 'provided' as const,
        period: plan.period,
        releasedAt: row.releasedAt,
        value: row.value,
        source: sourceOfStandardActual(row),
        // 量纲跟着码走，不跟着期次走：换期不换单位。
        ...(cell.unit === undefined ? {} : { unit: cell.unit })
      })
    })
    if (filled.some((fact) => fact === undefined)) continue
    for (const fact of filled) replaced.set(fact!.metricKey, fact!)
  }
  if (replaced.size === 0) return facts
  return facts.map((fact) => replaced.get(fact.metricKey) ?? fact)
}

/**
 * 标准表那一行的出处 → 卡片事实的三档出处：**全仓只有这一处映射**（源名守卫的锚点就在这一行）。
 * 期次闸补出来的格子也走它——另写一份就是第二个出处。
 */
function sourceOfStandardActual(row: Readonly<{ providerId: string }>): NonNullable<MacroIndicatorCardFact['source']> {
  return row.providerId === 'narwhal' ? 'narwhal' : '0xrouter'
}

/**
 * 标准表那几行 → 「期次 → 值」的阶梯（新到旧）。同一期有多行时取最新那行（接口已按时间倒序）。
 *
 * 解析不出数的行跳过：把「—」当成 0，会让期次闸把还没值的一期判成齐的。
 */
function standardLadder(rows: readonly MacroIndicatorStandardActual[]): readonly MacroIndicatorPeriodValue[] {
  const ladder: MacroIndicatorPeriodValue[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.period === undefined || seen.has(row.period)) continue
    const value = parseSourceNumber(row.actual)
    if (value === undefined) continue
    seen.add(row.period)
    ladder.push(Object.freeze({ period: row.period, value, releasedAt: row.releasedAt, providerId: row.providerId }))
  }
  return ladder
}

const unitByNarwhalUnit: Readonly<Record<string, 'percent' | 'thousands'>> = Object.freeze({
  percent: 'percent',
  thousands: 'thousands'
})

function rowsForMetric(
  repository: MacroIndicatorReadRepository,
  metricKey: MacroIndicatorCardKey,
  asOf: string
): readonly MacroIndicatorCardRow[] {
  const release = repository.readLatestReleaseForMetric({
    narwhalMeasure: narwhalMeasuresByMetricKey(metricKey)[0] ?? '',
    legacyIndicatorIds: legacyIndicatorIdsByMetricKey(metricKey),
    asOf
  })
  // 发布行**自己声明**的单位（即使这一期没有 actual，`unit` 仍在）优先；没有才看旧源原文的写法。
  const declaredUnit = release.narwhal === undefined ? undefined : unitOfMeasure(release.narwhal, metricKey)
  const legacyRows = release.legacy.map((row) => toLegacyRow(row, metricKey, declaredUnit))
  return release.narwhal === undefined
    ? legacyRows
    : [toNarwhalRow(release.narwhal, metricKey, release.legacy), ...legacyRows]
}

/**
 * 一次发布里**该指标**的那个值——一行只带一个 measure 的视角，所以单位、上期值不会串到别的指标上
 * （同一次非农发布里，失业率是百分比、新增就业是千人数）。
 *
 * `previousAsPublished` 取**旧源同一天那几行**的上期值，不用新源发布行的 `previous`：
 * 新源的 `previous` 是修订后的（非农 60），卡上要的是发布当时的（29）。
 */
function toNarwhalRow(
  release: NarwhalReleaseRow,
  metricKey: MacroIndicatorCardKey,
  legacy: readonly MacroCalendarLegacyMetricRow[]
): MacroIndicatorCardRow {
  const entry = release.values.find((value) => narwhalMeasureMetricKeys[value.measure] === metricKey)
  const value = parseSourceNumber(entry?.actual)
  const unit = entry?.unit === undefined ? undefined : unitByNarwhalUnit[entry.unit]
  const primaryMetricKey = release.values[0] === undefined ? undefined : narwhalMeasureMetricKeys[release.values[0].measure]
  const previousAsPublished = firstPreviousAsPublished(legacy)
  const period = periodOfLegacy(legacy)
  // 「预期」= 同一条发布里这个 measure 的 `consensus`；观测时刻用这次发布的 detectedAt。
  const consensus = parseSourceNumber(entry?.consensus)
  return {
    provider: 'narwhal',
    measureKeys: [metricKey],
    ...(primaryMetricKey === undefined ? {} : { primaryMetricKey }),
    ...(value === undefined ? {} : { measureValues: { [metricKey]: value } }),
    ...(previousAsPublished === undefined ? {} : { previousAsPublished }),
    ...(consensus === undefined ? {} : { consensus, consensusAsOf: release.detectedAt }),
    ...(period === undefined ? {} : { period }),
    ...(unit === undefined ? {} : { unit }),
    releasedAt: release.scheduledAt ?? `${release.scheduledDate}T00:00:00.000Z`
  }
}

function toLegacyRow(
  row: MacroCalendarLegacyMetricRow,
  metricKey: MacroIndicatorCardKey,
  declaredUnit: 'percent' | 'thousands' | undefined
): MacroIndicatorCardRow {
  const value = parseSourceNumber(row.actualDisplay)
  const previousAsPublished = parseSourceNumber(row.previousDisplay)
  const period = periodOfLegacy([row])
  const unit = declaredUnit ?? unitOfDisplay(row.actualDisplay) ?? unitOfDisplay(row.previousDisplay)
  return {
    provider: '0xrouter',
    measureKeys: [metricKey],
    primaryMetricKey: metricKey,
    ...(value === undefined ? {} : { value }),
    ...(previousAsPublished === undefined ? {} : { previousAsPublished }),
    ...(period === undefined ? {} : { period }),
    ...(unit === undefined ? {} : { unit }),
    releasedAt: row.scheduledAt
  }
}

/** 期次只从既有身份函数取：`2026-11-10` 那次 CPI 发布的身份属于 `2026-10`。 */

/**
 * 上期值：旧源在**发布当时**给的那个数。
 *
 * 缺就是缺——不拿新源发布行的 `previous` 顶（那是修订值），也不回填 0。
 */
function firstPreviousAsPublished(legacy: readonly MacroCalendarLegacyMetricRow[]): number | undefined {
  for (const row of legacy) {
    const previous = parseSourceNumber(row.previousDisplay)
    if (previous !== undefined) return previous
  }
  return undefined
}

function unitOfMeasure(release: NarwhalReleaseRow, metricKey: string): 'percent' | 'thousands' | undefined {
  const value = release.values.find((entry: NarwhalReleaseValue) => narwhalMeasureMetricKeys[entry.measure] === metricKey)
  return value?.unit === undefined ? undefined : unitByNarwhalUnit[value.unit]
}

/** 来源原文里的数：实现只有一处（`macroIndicatorSourceNumber`），这里转出给既有调用方。 */
export { parseSourceNumber }

function unitOfDisplay(display: string | undefined): 'percent' | 'thousands' | undefined {
  if (display === undefined) return undefined
  if (display.includes('%')) return 'percent'
  return /[Kk]$/.test(display.trim()) ? 'thousands' : undefined
}
