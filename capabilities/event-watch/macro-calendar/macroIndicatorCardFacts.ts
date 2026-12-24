import { MACRO_INDICATOR_CARD_KEYS, type MacroIndicatorCardKey } from './macroIndicatorCardGroups'
import { zeroXRouterIndicatorIdentities } from './marketCalendarMetricIdentity'
import { narwhalMeasureMetricKeys } from './marketCalendarNarwhalMeasureKeys'
import { formatIndicatorCardValue, type MacroIndicatorCardValueKind }
  from '../contracts/macroIndicatorCardDisplay'

/**
 * 三张关键指标卡的取值事实——**按身份取，不按名字、不按标题**。
 *
 * 取值链（用户 2026-11-13 定）：
 * 1. 该 `metric_key` 最新一次**已发布**的值；
 * 2. Narwhal 有该 measure 的值 → 用 Narwhal；
 * 3. Narwhal 没有（今天 per-measure 的 `actual` 还没入库）→ **回退旧源同身份的值**；
 * 4. 两边都没有 → 才是「未提供」。
 *
 * 两条禁令来自实测：不许拿发布行的 `actual` 冒充同一发布里的另一个 measure——
 * CPI 那行的 `actual` 是核心月率 0.3，CPI 年率是 3.7；就业那行的主 measure 是政府就业。
 * 所以一行只有在「它的主身份就是这个 key」或「它带了这个 measure 的值」时才算数。
 */
/**
 * 12 个码的唯一出处是**分组表**（`macroIndicatorCardGroups.ts`）——分组行里写着 `metric_key`，
 * 顺序即卡内行序，左右两张卡按同一个顺序逐行对齐。这里只把它们转出来，不另写一份：
 * 两组名单曾经各写一遍，删掉一行时卡片与设置页会各显示各的数量。
 *
 * 年率两条是**季调**（BEA 的公布口径就是季调，原来挂在 NSA 码下是码缺了、不是数错了）；
 * NSA 两个码保留在分组表的退役表里，给将来的未季调来源。
 */
export { MACRO_INDICATOR_CARD_KEYS }
export type { MacroIndicatorCardKey }

export type MacroIndicatorCardRow = Readonly<{
  provider: 'narwhal' | '0xrouter'
  /** 这次发布覆盖的全部 metric_key（Narwhal 的 `measure_keys`；旧源按 indicator_id 映射）。 */
  measureKeys: readonly string[]
  /** 主 measure 的身份：这一行的 `actual` 属于它。 */
  primaryMetricKey?: string
  /** per-measure 的值（Narwhal 落库后才有）。 */
  measureValues?: Readonly<Record<string, number>>
  /** 旧源的单值：`provider_actual_json` 解析出来的数。 */
  value?: number
  /**
   * **首发布时的上一期实际值**（旧源的 `provider_previous`）。
   *
   * 不是来源当前的 `previous`：非农那次首发布上期是 29，修订后是 60，两者不能换着用
   * （用 60 会把「较上期（未修正）+136K」算成 +105K）。
   */
  previousAsPublished?: number
  /** 来源问卷给的「预期」原文值，以及它在哪一刻被观测到、由哪个来源给（三样齐全才带得出去）。 */
  consensus?: number
  consensusAsOf?: string
  period?: string
  releasedAt: string
  unit?: 'percent' | 'thousands'
}>

/**
 * **这一格为什么没有数**（期次层）：还没到（待发布）/ 到了但没有值以及原因。
 * 只挂在某一行发布上，不是整码属性——标成整码会让读者以为这个指标永远没有数。
 */
export type MacroIndicatorCardGap = Readonly<{
  pending?: Readonly<{ period?: string; releaseAt: string }>
  missing?: Readonly<{
    reason: 'structural-no-source' | 'source-no-value'
    basis?: string
    /**
     * 这条缺值属于**哪一期**。期次闸要它：缺值原因只有挂在自己那一期上才算数——
     * 把 10 月的「无此数据」写在 9 月的值旁边，是另一种混期（架构师 2026-11-25）。
     */
    period?: string
  }>
}>

export type MacroIndicatorCardFact = Readonly<{
  metricKey: MacroIndicatorCardKey
  /**
   * `provided`：取到了值；`missing-current`：发布了但没有这一期的值；
   * `not-recorded`：库里没有这个指标的任何发布行（不是「没发布」，是「没收录」）。
   */
  state: 'provided' | 'missing-current' | 'not-recorded'
  period?: string
  /** **一次发布**发生的时刻。只有日历库里有那场发布才有；官方序列的一次观测不算。 */
  releasedAt?: string
  /**
   * 官方序列的**观测日**（`2026-10-01` 这种月初日期）：它回答「我们什么时候看到这个数」，
   * 不回答「这件事什么时候发生」。两个时间混用会让读者以为那天有一场发布，而日历上根本没有。
   * 卡片有 `releasedAt` 就写「刚发布 N 天」，只有这个就写「更新于 MM-DD」。
   */
  seriesObservedAt?: string
  value?: number
  /** 首发布时的上一期实际值；缺它就不能显示「较上期」，也不许拿修订值顶。 */
  previousAsPublished?: number
  /** 上一期那个数从哪来：官方序列（FRED）还是日历库；以及它的观测时刻。 */
  previousSource?: 'fred' | 'release'
  previousObservedAt?: string
  /** 官方序列**读不到**（不是「没有值」）：那一格要说「暂时读不到」，不许拿旧数字冒充。 */
  previousUnreadable?: boolean
  /**
   * 共识：**五元组**（值 + 期次 + `asOf` + 出处 + 盘口才要的成交量）。今天是商业源问卷这一档。
   * 期次在 `period` 上——缺它就不带出去（那会变成一个「看起来像答案的数」）。
   */
  consensus?: Readonly<{
    value: number
    provenance: 'source-survey'
    asOf: string
  }>
  /**
   * **下一期**：排期只从日历那一处来（`nextReleaseFor`），盘口只对还没发布的那一期有意义。
   *
   * 与本期 `consensus` 分成两块，不是为了字段好看：盘是「下一期」的盘，塞进本期那一格，
   * 就是把 10 月的实际配上 11 月的预期——今天反复出的期次错位。
   */
  next?: Readonly<{
    period: string
    releaseAt: string
    /** 发布时刻的精度：`date` 时 `releaseAt` 只是那天的占位，**能算天数、不能倒计时**。 */
    timePrecision?: 'minute' | 'date'
    /**
     * 预期：**盘口 → 数据商**的取舍只在这里做一次（用户 2026-11-14 定：有盘就用盘口，
     * 没盘退到数据商，再没有就不显示；手填不在这条自动链里）。
     *
     * `provenance` 是**必填**——「预期有值却不带来源」在类型上就不可能，
     * 因为同一列里两种来源混着而读者分不出来，比缺一个数更糟。
     */
    expected?: Readonly<{
      value: number
      provenance: 'market-implied' | 'source-survey'
      asOf: string
      /** 只有盘口那一档有成交量；数据商没有这个数，就不带这个字段。 */
      marketVolume?: number
      /**
       * 这一期盘口的站内页，**只从采集到的读数里带出来**。
       *
       * 有值必带（盘口那一档的读数本身就意味着那一场被源核对过）；数据商那一档没有这一位。
       * 卡上据此把这个数字做成可点：没有地址就是纯数字，**不许按名字拼一个**——
       * 拼出来的地址会打开一个我们没核对过的页面，比不可点更糟。
       */
      marketUrl?: string
    }>
    /**
     * 日历源/小弟回补的共识（与盘口**并列**，用户 2026-12-25）：盘口在时它作第二来源显示，
     * 盘口不在时它就是主预期。没有共识就不带这个字段。
     */
    surveyExpected?: Readonly<{ value: number; asOf: string }>
    /** 完全没值时的原因：`no-market` 是确实没盘也没数据商值；`unreadable` 是读失败。 */
    expectedState?: 'no-market' | 'unreadable'
  }>
  unit?: 'percent' | 'thousands'
  source?: 'narwhal' | '0xrouter' | 'fred'
  /**
   * **这一格为什么没有数**（Chief 2026-11-19 的产品 41 号文）：两种情况不许混。
   *
   * - `pending`：这一期还没发布、排期在未来 → 卡上写「待发布」；
   * - `missing`：已经发布但没有值，原因取标准表的 `missing_reason` 闭集：
   *   `structural-no-source` → 「无此数据」（这一期本来就没有来源，ⓘ 用 `basis` 那句）；
   *   `source-no-value` → 「未提供」（来源这一项没给，ⓘ 固定一句）。
   *
   * **只出现在期次层**：它跟着某一行发布走，不是整码的属性——把「无此数据」标成整码，
   * 读者会以为这个指标永远没有数。
   */
  gap?: MacroIndicatorCardGap
}>

/** 旧源的 `indicator_id` → 我们规范 key 的反查（同一张表，不另写一份）。 */
export function legacyIndicatorIdsByMetricKey(metricKey: string): readonly string[] {
  return Object.entries(zeroXRouterIndicatorIdentities)
    .filter(([, entry]) => entry.metricKey === metricKey)
    .map(([indicatorId]) => indicatorId)
}

/**
 * 规范 key → 新源 `measure` 的反查（同一张表，不另写一份）。
 *
 * 那张表是双射（128 measure ↔ 128 key），所以反查唯一；查不到就没有新源口径。
 */
export function narwhalMeasuresByMetricKey(metricKey: string): readonly string[] {
  return Object.entries(narwhalMeasureMetricKeys)
    .filter(([, mapped]) => mapped === metricKey)
    .map(([measure]) => measure)
}

/** 同一时刻两个源都有一行时取新源；其余取更晚的那条。 */
/** 共识必须有值 + 观测时刻 + 出处名；缺一样就不带出去——半个共识比没有更像答案。 */
function consensusOf(row: MacroIndicatorCardRow): Partial<Pick<MacroIndicatorCardFact, 'consensus'>> {
  // 出处 = 这一行的 provider（`fact.source`），不在这里再写一个源名。
  if (row.consensus === undefined || row.consensusAsOf === undefined) return {}
  if (row.period === undefined) return {}
  return { consensus: Object.freeze({ value: row.consensus, provenance: 'source-survey' as const, asOf: row.consensusAsOf }) }
}

function latestRow(rows: readonly MacroIndicatorCardRow[]): MacroIndicatorCardRow | undefined {
  return rows.reduce<MacroIndicatorCardRow | undefined>((best, row) => {
    if (!best) return row
    const mine = Date.parse(row.releasedAt)
    const theirs = Date.parse(best.releasedAt)
    if (mine > theirs) return row
    return mine === theirs && row.provider === 'narwhal' ? row : best
  }, undefined)
}

/**
 * 一个 key 的取值：Narwhal 的 per-measure 值优先，其次旧源同身份的值，最后如实说缺什么。
 *
 * 「发布行覆盖了这个 key 但值属于别的 measure」→ 不算取到值；这正是今天 CPI/就业的情形，
 * 不许用主 measure 的数去顶。
 */
export function resolveMacroIndicatorFact(
  metricKey: MacroIndicatorCardKey,
  rows: readonly MacroIndicatorCardRow[]
): MacroIndicatorCardFact {
  const covering = rows.filter((row) => row.measureKeys.includes(metricKey))
  const narwhalValue = latestRow(covering.filter((row) =>
    row.provider === 'narwhal' && row.measureValues?.[metricKey] !== undefined))
  if (narwhalValue) {
    return {
      metricKey, state: 'provided', source: 'narwhal',
      ...(narwhalValue.period === undefined ? {} : { period: narwhalValue.period }),
      releasedAt: narwhalValue.releasedAt,
      value: narwhalValue.measureValues![metricKey]!,
      ...(narwhalValue.previousAsPublished === undefined ? {} : { previousAsPublished: narwhalValue.previousAsPublished }),
      ...consensusOf(narwhalValue),
      ...(narwhalValue.unit === undefined ? {} : { unit: narwhalValue.unit })
    }
  }
  // 旧源：只有「这一行的主身份就是这个 key」的单值才算这个指标的值。
  const legacy = latestRow(covering.filter((row) =>
    row.provider === '0xrouter' && row.value !== undefined && row.primaryMetricKey === metricKey))
  if (legacy) {
    return {
      metricKey, state: 'provided', source: '0xrouter',
      ...(legacy.period === undefined ? {} : { period: legacy.period }),
      releasedAt: legacy.releasedAt,
      value: legacy.value!,
      ...(legacy.previousAsPublished === undefined ? {} : { previousAsPublished: legacy.previousAsPublished }),
      ...consensusOf(legacy),
      ...(legacy.unit === undefined ? {} : { unit: legacy.unit })
    }
  }
  const latestCovering = latestRow(covering)
  if (latestCovering) {
    // 发布了，但这一期没有这个 measure 的值——值级缺失，不是没有这条发布。
    // 这一期没有值，但上一期的实际值仍要带出来（CPI 2026-10：本期空、上一期 3.7%）。
    const withPrevious = latestRow(covering.filter((row) => row.previousAsPublished !== undefined))
    // 期次可能只挂在另一源那一行上（新源发布行不带期次，旧源同身份行带）：取**任何一行有期次的那期**。
    const withPeriod = latestRow(covering.filter((row) => row.period !== undefined))
    const period = latestCovering.period ?? withPeriod?.period
    return {
      metricKey, state: 'missing-current',
      ...(period === undefined ? {} : { period }),
      releasedAt: latestCovering.releasedAt,
      ...(withPrevious?.previousAsPublished === undefined ? {} : { previousAsPublished: withPrevious.previousAsPublished }),
      ...consensusOf(latestCovering)
    }
  }
  return { metricKey, state: 'not-recorded' }
}

export function resolveMacroIndicatorFacts(rows: readonly MacroIndicatorCardRow[]): readonly MacroIndicatorCardFact[] {
  return MACRO_INDICATOR_CARD_KEYS.map((key) => resolveMacroIndicatorFact(key, rows))
}

/**
 * **借备源预期时「不借」的理由**（闭集，用户 2026-11-11 口径：状态/理由必须是固定枚举）。
 *
 * 三种分开记，出问题时才知道是口径不对还是数据没到：
 * - `backup-actual-mismatch`：备源那一行自己的实际值与卡片显示的实际值对不上（口径不同的信号）；
 * - `backup-period-mismatch`：期次对不上（拿 10 月的预期配 9 月的实际）；
 * - `backup-consensus-missing`：备源这一期压根没给预期。
 */
export type MacroIndicatorBackupExpectationRejection =
  | 'backup-actual-mismatch'
  | 'backup-period-mismatch'
  | 'backup-consensus-missing'

/** 备源那一行的读数（同一次发布、同一个测度）：`period` 与 `observedAt` 必填，缺一个就不借。 */
export type MacroIndicatorBackupExpectation = Readonly<{
  indicatorId: string
  period: string
  observedAt: string
  /** 备源自己的实际值（数字）。缺＝这一期它没给实际值，比不了。 */
  actual?: number
  /** 备源的问卷预期。缺＝这一期它没给预期。 */
  consensus?: number
}>

export type MacroIndicatorBackupExpectationDecision = Readonly<{
  fact: MacroIndicatorCardFact
  /** 不借的理由；借了就 `undefined`。调用方据此记一条日志（只记不显示）。 */
  rejected?: MacroIndicatorBackupExpectationRejection
}>

/**
 * **借备源的预期，但先对实际值**（用户 2026-11 拍板，Chief 2026-11-27 落地）。
 *
 * 判据只有一条：备源那一行自己的实际值与卡片显示的实际值，**同期同测度、按卡片显示精度
 * 四舍五入后完全相等**，才许用它的预期算高低。不相等就不借、不出标记，只记一条日志。
 *
 * 三条不许走样的边界：
 * 1. **比对用卡片同一个格式化函数**（`formatIndicatorCardValue`），不另写四舍五入——
 *    另写一个 `Math.round(x * 10) / 10` 在 .x5 边界上会和 `toFixed` 分叉，标记会悄悄不出现；
 * 2. **实际值与预期必须来自同一条备源行**（同一个 `indicatorId` + 同一期）：拼行的话两个数
 *    永远对得上，比对就白做了；
 * 3. **卡片已经有共识就不借**：主源给了预期就以主源为准，备源只在缺的时候补位。
 *
 * 不要求先证明两条序列等值（两期样本证明不了）：靠这条现场比对把口径风险交给数值去挡——
 * 万一未季调与季调真的不一样，两条实际值会先打架，标记自动不出现。
 */
export function applyBackupExpectation(input: Readonly<{
  fact: MacroIndicatorCardFact
  /** 这一行的量纲（决定显示精度）；来自分组表，不在这里重写。 */
  kind: MacroIndicatorCardValueKind
  backup?: MacroIndicatorBackupExpectation
}>): MacroIndicatorBackupExpectationDecision {
  const { fact, kind, backup } = input
  // 主源已经给了预期：备源只在缺的时候补位，不覆盖。
  if (fact.consensus !== undefined || backup === undefined) return { fact }
  if (fact.period === undefined || backup.period.trim() === '' || backup.period !== fact.period) {
    return { fact, rejected: 'backup-period-mismatch' }
  }
  if (backup.consensus === undefined) return { fact, rejected: 'backup-consensus-missing' }
  if (fact.value === undefined || backup.actual === undefined) return { fact, rejected: 'backup-actual-mismatch' }
  // 显示精度：两边都走卡片那个格式化函数，比的是读者看到的那两个串。
  if (formatIndicatorCardValue(fact.value, kind) !== formatIndicatorCardValue(backup.actual, kind)) {
    return { fact, rejected: 'backup-actual-mismatch' }
  }
  return {
    fact: Object.freeze({
      ...fact,
      consensus: Object.freeze({
        value: backup.consensus,
        // 出处是商业源的问卷，与主源同一档；来源名由 `fact.source` 决定，这里不写句子。
        provenance: 'source-survey' as const,
        asOf: backup.observedAt
      })
    })
  }
}
