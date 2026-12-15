import type { SignalSeverity } from '../../../contracts/moduleSignal'
import type { TriggerSkipReason } from './triggerSkipReasons'
import { leadingOutcome, type PolicyPathDistribution, type PolicyPathOutcome } from '../../../contracts/policyPath'

/**
 * 国债曲线与利率路径什么时候叫醒一次分析。
 *
 * **两条规则、七个阈值，全仓只出现一次**（阈值口径情报模块产品经理 2026-12-06 拿本机 391 个交易日
 * 实测定的：8bp 曲线约 2.76 次/月、利差 5bp 1.59 次/月、实际利率 10bp 0.42 次/月，合并 3.72 次/月；
 * 收紧到 10/6/12 掉到 1.9 次/月，会漏掉一半真事件）：
 *
 * - **曲线**（`curve-shift`）：三条门槛合成一条规则——2Y 或 10Y 单日 |Δ| ≥ 8bp；10Y−2Y 利差单日
 *   |Δ| ≥ 5bp **或跨过 0**；10Y 实际利率 |Δ| ≥ 10bp。任一成立即 medium；10Y/2Y ≥ 15bp、跨 0、
 *   实际 ≥ 12bp 为 high。三条**不分成三个规则 id**：它们描述同一件事（贴现率这条线今天动了），
 *   分开会在同一天出三份解读。
 * - **路径**（`policy-path-repricing`）：下次会议**领先桶概率** |Δ| ≥ 10pp，或**五桶合成的隐含变动**
 *   |Δ| ≥ 8bp。任一成立即 medium；≥20pp、≥15bp、**领先桶翻转**为 high。
 *
 *   T5 补的**不是**「整条分布一起挪」：概率归一，五桶同向挪会互相抵消，全桶一起挪反而是两条门槛
 *   都不响的那种情况。T5 真正补的是**非领先桶**被重定价——尤其两端 ±50 的开口桶：20pp 从
 *   `cut-50-plus` 挪到 `hike-50-plus` 是 10bp，而领先桶一点没动，T4 不响（2026-12-06 更正；用例
 *   里那条夹具必须是非领先桶，不许拿「全桶同移」当证明）。
 *
 * 这里**只做判定**：
 *
 * - 不读库、不取当前时间、不拼信号、不做日去重（去重是桶键的职责，`buildSignalDedupeKey` 一处算）。
 * - 「单日」是**最近两个有值观测之差**，两点各自带观测日。休市那天没有行，所以绝不按自然日算，
 *   也绝不拿采集时刻当观测日。两点相隔超过 `maximumBaselineGapDays` 个日历日就不判：那不是单日
 *   变动，是十天的变动，记 `baseline-too-old`。
 * - 路径的波动用现成的**滚动 24 小时**（`changeInPp24h` / `expectationChange24hBp`），不换日历日：
 *   周一比上周五在盘口上是一个假的三天变动。
 *
 * 阈值为什么是这几个数写进 `02-ust-rates.md` §3；这里只保留数字本身，一改这里必须同步改文档。
 */

export type UstRatesRuleId = 'curve-shift' | 'policy-path-repricing'

/** 一天一个的收盘读数。`day` 是它**所属**的那一天（交易所交易日），不是采集到它的那一刻。 */
export type UstRatesPoint = Readonly<{ day: string; value: number }>

/** 相邻两个有值观测。缺前一日就是 `previous` 缺席，不是 0、不沿用前一天。 */
export type UstRatesPair = Readonly<{ latest: UstRatesPoint; previous?: UstRatesPoint }>

/**
 * 判不了的理由。**理由决定的是「出不出那一条 unavailable 信号」**，不是换一句文案：
 *
 * - `read-failed` / `no-new-reading` / `no-baseline` / `baseline-too-old` 是**缺口**：数据本该在却
 *   没有（或不可比），出一条 `unavailable` 让扫描计进 `skipped.unreadable`，读者才不会以为今天是
 *   一个平静的交易日。
 * - `source-disabled` 是**预期内**：读者自己关的源，不该被告知「你的分析缺了一块」。
 *
 * 休市**不在这里**：休市那天没有新收盘，所以那两个观测不变，桶键还是同一个交易日，天然只出一次
 * ——那由桶键保证（`signals/ustRatesSignal.test.ts` 用「周五判完、周六再扫」钉住），不需要一个
 * 永远不响的理由码。同理没有 `no-meeting`：`queryPolicyPath` 把「没有下次会议」与「源读不到」都
 * 收成同一个 `unavailable`，在这一层分不出来，加一个分不出来的键就是假承诺。
 */
export type UstRatesUnavailableReason = Extract<
  TriggerSkipReason,
  'read-failed' | 'no-new-reading' | 'no-baseline' | 'baseline-too-old' | 'source-disabled'
>

/** 曲线的一条腿：名义 2Y、名义 10Y、10Y 实际利率、10Y−2Y 利差。利差由快照那一处算，这里只读。 */
export type UstRatesCurveArm = '2y' | '10y' | 'spread' | 'real-10y'

export type UstRatesCurveReading = Readonly<{
  /** 四腿都可能有、也可能没有：缺哪一条由判定说清楚，不在读侧丢掉整份读数。 */
  arms: Readonly<Partial<Record<UstRatesCurveArm, UstRatesPair>>>
}>

export type UstRatesPathReading = Readonly<{
  /** 最新观测的瞬间（ISO，毫秒）。它所属的那一天就是去重桶。 */
  observedAt: string
  /** 现价领先桶的桶名与占比。 */
  leading: Readonly<{ outcome: PolicyPathOutcome; probability: number }>
  /** 滚动 24 小时的领先桶概率变动（pp）。没有 24 小时前的观测时缺席。 */
  changeInPp24h?: number
  /** 滚动 24 小时的五桶合成隐含变动（bp）。缺席同上。 */
  expectationChange24hBp?: number
  /** 24 小时前的五桶分布，用来判「领先桶翻转」。缺席同上。 */
  baselineDistribution?: PolicyPathDistribution
}>

/** 一条命中。不是信号：`values` 里只写这一回真正用过的读数与它的阈值，成对写。 */
export type UstRatesHit = Readonly<{
  ruleId: UstRatesRuleId
  severity: SignalSeverity
  /** 哪几把尺过线，按固定顺序。进账本不进读者可见文案：事后复核分得清是哪条腿动的。 */
  matchedBy: readonly string[]
  values: Readonly<Record<string, number>>
}>

export type UstRatesDecision =
  | Readonly<{ state: 'hit'; hit: UstRatesHit }>
  /** 判过、没到线：什么都不产出。安静不是信号，也不需要一条「我判过」的行。 */
  | Readonly<{ state: 'quiet' }>
  /** 判不了（缺口）：出一条 `unavailable`，只写覆盖数不写读数。 */
  | Readonly<{ state: 'unavailable'; reason: Exclude<UstRatesUnavailableReason, 'source-disabled'>; values: Readonly<Record<string, number>> }>
  /** 预期内不出信号（源被读者关掉）。 */
  | Readonly<{ state: 'not-applicable'; reason: 'source-disabled' }>

export const ustRatesTriggerPolicy = Object.freeze({
  version: 'marketIntelligenceUstRatesTriggerPolicy.v1',
  moduleId: 'ust-rates',
  /**
   * 两条规则各自的**观测粒度**，也是去重桶的粒度。
   *
   * 曲线是交易所交易日的官方收盘：桶按数据所属的交易日，周末与假期没有新行也就没有新桶。
   * 路径是盘口观测（一天多次），桶按观测所属的那个 UTC 日。
   */
  cadence: Object.freeze({ 'curve-shift': 'trading-day', 'policy-path-repricing': 'calendar-day' } as const),
  curve: Object.freeze({
    /** T1：任一期限单日 |Δ| ≥ 8bp。期限闭集只有 2Y 与 10Y（产品经理 2026-12-06 定）。 */
    moveBp: Object.freeze({ '2y': 8, '10y': 8 }),
    /** T2：利差单日 |Δ| ≥ 5bp，或跨过 0（跨 0 不看幅度）。 */
    spreadBp: 5,
    /** T3：10Y 实际利率单日 |Δ| ≥ 10bp。 */
    real10yBp: 10,
    /** high：名义 15bp、实际 12bp、或利差跨 0。 */
    highNominalBp: 15,
    highReal10yBp: 12
  }),
  path: Object.freeze({
    /** T4：领先桶概率 |Δ| ≥ 10 个百分点。 */
    probabilityPp: 10,
    /** T5：五桶合成隐含变动 |Δ| ≥ 8bp。 */
    expectationBp: 8,
    /** high：≥20pp、≥15bp、或领先桶翻转。 */
    highProbabilityPp: 20,
    highExpectationBp: 15
  }),
  /**
   * 两个观测相隔超过这么多日历日就不当「单日」判：五个日历日覆盖一个长假（含周末）的正常间隔，
   * 超过它就是「上一可用读数太旧」，拿它冒充单日会把十天的变动说成今天。
   */
  maximumBaselineGapDays: 5
})

const DAY_MS = 24 * 60 * 60 * 1_000

/** 两点相隔几个日历日；缺前一日或日期不合规时 `undefined`（不猜）。 */
export function baselineGapDays(pair: UstRatesPair): number | undefined {
  if (pair.previous === undefined) return undefined
  const latest = dayMs(pair.latest.day)
  const previous = dayMs(pair.previous.day)
  if (latest === undefined || previous === undefined || latest < previous) return undefined
  return Math.round((latest - previous) / DAY_MS)
}

/**
 * 曲线的判定：三条门槛合成一条规则。
 *
 * 缺腿的顺序是**先问有没有前一日、再问基准是不是太旧**：前者是「读到了但没法比」，后者是
 * 「能比但这比的是十天」。
 */
export function decideCurveShift(reading: UstRatesCurveReading): UstRatesDecision {
  const arms = reading.arms
  const present = (['2y', '10y', 'spread', 'real-10y'] as const).filter((arm) => arms[arm] !== undefined)
  if (present.length === 0) return unavailable('no-new-reading', 0, 4)
  const comparable = present.filter((arm) => arms[arm]!.previous !== undefined)
  if (comparable.length < present.length) return unavailable('no-baseline', comparable.length, 4)
  for (const arm of present) {
    const gap = baselineGapDays(arms[arm]!)
    if (gap === undefined) return unavailable('no-baseline', comparable.length, 4)
    if (gap > ustRatesTriggerPolicy.maximumBaselineGapDays) return unavailable('baseline-too-old', comparable.length, 4)
  }

  // 利率是百分数：1bp = 0.01 个百分点，所以差值 ×100 才是 bp，保留一位小数。
  const delta = (arm: UstRatesCurveArm): number =>
    Math.round((arms[arm]!.latest.value - arms[arm]!.previous!.value) * 1000) / 10

  const change2y = arms['2y'] === undefined ? undefined : delta('2y')
  const change10y = arms['10y'] === undefined ? undefined : delta('10y')
  const changeSpread = arms.spread === undefined ? undefined : delta('spread')
  const changeReal = arms['real-10y'] === undefined ? undefined : delta('real-10y')

  const moved2y = change2y !== undefined && Math.abs(change2y) >= ustRatesTriggerPolicy.curve.moveBp['2y']
  const moved10y = change10y !== undefined && Math.abs(change10y) >= ustRatesTriggerPolicy.curve.moveBp['10y']
  const movedSpread = changeSpread !== undefined && Math.abs(changeSpread) >= ustRatesTriggerPolicy.curve.spreadBp
  // 跨 0 是符号翻转，不是幅度：+2 → −1 是跨 0，−2 → −4 不是。两条腿都读到才判。
  const crossedZero = arms.spread !== undefined && crossesZero(arms.spread)
  const movedReal = changeReal !== undefined && Math.abs(changeReal) >= ustRatesTriggerPolicy.curve.real10yBp

  if (!moved2y && !moved10y && !movedSpread && !crossedZero && !movedReal) return QUIET

  const matchedBy: UstRatesCurveArm[] = []
  if (moved2y) matchedBy.push('2y')
  if (moved10y) matchedBy.push('10y')
  if (movedSpread || crossedZero) matchedBy.push('spread')
  if (movedReal) matchedBy.push('real-10y')

  const values: Record<string, number> = {}
  if (moved2y) Object.assign(values, { change2yBp: change2y!, threshold2yBp: ustRatesTriggerPolicy.curve.moveBp['2y'] })
  if (moved10y) Object.assign(values, { change10yBp: change10y!, threshold10yBp: ustRatesTriggerPolicy.curve.moveBp['10y'] })
  if (changeSpread !== undefined && (movedSpread || crossedZero)) {
    Object.assign(values, { changeSpreadBp: changeSpread, thresholdSpreadBp: ustRatesTriggerPolicy.curve.spreadBp })
  }
  if (movedReal) Object.assign(values, { changeReal10yBp: changeReal!, thresholdReal10yBp: ustRatesTriggerPolicy.curve.real10yBp })
  if (crossedZero) values.crossedZero = 1
  if (present.every((arm) => baselineGapDays(arms[arm]!) === 1)) values.adjacentTradingDays = 1
  else values.daysApart = Math.max(...present.map((arm) => baselineGapDays(arms[arm]!)!))

  const high = crossedZero ||
    (change10y !== undefined && Math.abs(change10y) >= ustRatesTriggerPolicy.curve.highNominalBp) ||
    (change2y !== undefined && Math.abs(change2y) >= ustRatesTriggerPolicy.curve.highNominalBp) ||
    (changeReal !== undefined && Math.abs(changeReal) >= ustRatesTriggerPolicy.curve.highReal10yBp)
  if (high) {
    values.highNominalBp = ustRatesTriggerPolicy.curve.highNominalBp
    values.highReal10yBp = ustRatesTriggerPolicy.curve.highReal10yBp
  }

  return hit('curve-shift', high ? 'high' : 'medium', matchedBy, values)
}

/**
 * 路径的判定：两条门槛合成一条规则。
 *
 * 两个变动都缺席时是**没有 24 小时基线**（新会议刚开始收数、或采集停了很久），不是「没动」。
 * 只有一支缺席时用另一支判：一天里概率没怎么变而整条分布挪了 8bp，是真事。
 */
export function decidePolicyPathRepricing(reading: UstRatesPathReading): UstRatesDecision {
  if (reading.changeInPp24h === undefined && reading.expectationChange24hBp === undefined) {
    return unavailable('no-baseline', 1, 2)
  }
  const probabilityMoved = reading.changeInPp24h !== undefined &&
    Math.abs(reading.changeInPp24h) >= ustRatesTriggerPolicy.path.probabilityPp
  const expectationMoved = reading.expectationChange24hBp !== undefined &&
    Math.abs(reading.expectationChange24hBp) >= ustRatesTriggerPolicy.path.expectationBp
  // 领先桶翻转**只抬严重度，不单独触发**（阈值口径：它是 severity 那一栏的一条）。翻转而两条门槛
  // 都没过（49% ↔ 48%）是一次平手，不是重定价；让它单独开一次口，规则就变成「每天都能响」。
  const flipped = leadingFlipped(reading)
  if (!probabilityMoved && !expectationMoved) return QUIET

  const matchedBy: string[] = []
  if (probabilityMoved) matchedBy.push('leading-probability')
  if (expectationMoved) matchedBy.push('implied-change')

  const values: Record<string, number> = {
    leadingOutcomeProbabilityPercent: Math.round(reading.leading.probability * 1000) / 10
  }
  if (reading.changeInPp24h !== undefined) {
    Object.assign(values, { change24hPp: reading.changeInPp24h, thresholdPp: ustRatesTriggerPolicy.path.probabilityPp })
  }
  if (reading.expectationChange24hBp !== undefined) {
    Object.assign(values, {
      expectationChange24hBp: reading.expectationChange24hBp,
      thresholdExpectationBp: ustRatesTriggerPolicy.path.expectationBp
    })
  }
  if (flipped) values.leadingFlipped = 1
  const high = flipped ||
    (reading.changeInPp24h !== undefined && Math.abs(reading.changeInPp24h) >= ustRatesTriggerPolicy.path.highProbabilityPp) ||
    (reading.expectationChange24hBp !== undefined &&
      Math.abs(reading.expectationChange24hBp) >= ustRatesTriggerPolicy.path.highExpectationBp)
  if (high) {
    values.highProbabilityPp = ustRatesTriggerPolicy.path.highProbabilityPp
    values.highExpectationBp = ustRatesTriggerPolicy.path.highExpectationBp
  }
  return hit('policy-path-repricing', high ? 'high' : 'medium', matchedBy, values)
}

const QUIET: UstRatesDecision = Object.freeze({ state: 'quiet' as const })

function hit(ruleId: UstRatesRuleId, severity: SignalSeverity, matchedBy: readonly string[], values: Record<string, number>): UstRatesDecision {
  return { state: 'hit', hit: Object.freeze({ ruleId, severity, matchedBy: Object.freeze([...matchedBy]), values: Object.freeze(values) }) }
}

function unavailable(
  reason: Exclude<UstRatesUnavailableReason, 'source-disabled'>,
  covered: number,
  required: number
): UstRatesDecision {
  // 覆盖数用**读到了几支 / 要求几支**：缺口行只许写这两个数，一个读数都不许带（带一个就会被读成
  // 「今天的读数就是这个」）。名字用 covered/required 而不是 coveredDays，因为这条规则判的是一对
  // 观测之差，不是多日之和，没有「天数」这个分母。
  return { state: 'unavailable', reason, values: Object.freeze({ covered, required }) }
}

/** 领先桶相对 24 小时前是不是换了；没有基线分布就没有这件事。 */
function leadingFlipped(reading: UstRatesPathReading): boolean {
  const baseline = reading.baselineDistribution
  if (baseline === undefined) return false
  return leadingOutcome(baseline).outcome !== reading.leading.outcome
}

function crossesZero(pair: UstRatesPair): boolean {
  if (pair.previous === undefined) return false
  const previous = pair.previous.value
  const latest = pair.latest.value
  if (!Number.isFinite(previous) || !Number.isFinite(latest)) return false
  return (previous > 0 && latest < 0) || (previous < 0 && latest > 0)
}

function dayMs(day: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return undefined
  const parsed = Date.parse(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== day) return undefined
  return parsed
}
