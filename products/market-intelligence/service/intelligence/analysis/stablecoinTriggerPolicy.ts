/**
 * 稳定币什么时候叫醒一次分析（用户 2026-11-28 定稿，口径见
 * `docs-private/products/market-intelligence/11-ai-analysis-rules/04-capital.md` §3）。
 *
 * 三条规则、每个阈值全仓只出现一次。这里**只做判定**：
 *
 * - 不读库、不取当前时间、不算百分比、不求和。输入是快照里已经算好的读数
 *   （`contracts/stablecoinDailySeries.ts` 是唯一实现），字段缺席＝窗口不足＝这一格不判，
 *   绝不退回去自己补算——补算一处，派生一处，两份口径迟早对不上。
 * - 不产 `ModuleSignal`：模块 id 今天还不存在（`moduleIds` 是七档、没有资金面），
 *   把 signal 拼出来就等于替共享契约做决定。
 * - 不做「同一规则同一 UTC 日只跑一次」：那是桶键（`moduleId:ruleId:asset:day`）的职责。
 *   纯函数里再挂一层日去重，就是第二份口径，两处一漂就变成「一天叫两次」或「一天一次都不叫」。
 *
 * 阈值为什么是这几个数、为什么两个方向不对称，写在文档 §3 的「实测与理由」列里；
 * 这里只保留数字本身，一改这里就必须同步改文档，用例 `stablecoinTriggerPolicy.test.ts`
 * 把这一组数钉死。
 */

/** 触发方向：流出（池子在缩）／流入（池子在涨）。两边的阈值不同，见 policy。 */
export type StablecoinTriggerDirection = 'inflow' | 'outflow'

export type StablecoinTriggerRuleId =
  | 'stablecoin-daily-jump'
  | 'stablecoin-flow-7d'
  | 'stablecoin-direction-flip'

/**
 * 5 日累计读数。**由调用方提供，不在这里算**。
 *
 * 为什么不在快照里：快照只有 1／7／30 三格（`STABLECOIN_WINDOWS`），而给那个列表加一个 5
 * 会连带改卡片（`capitalConditionsModel.ts` 按天数取字段，5 会落进 30 日那一支）与图表。
 * 那是可见界面改动，得先定「卡片要不要多一格」，不是判定函数能拍的。
 *
 * `percent` 的分母是**5 日前那天的总供给**（与卡片三格同一个分母口径），由同一个实现算好传进来。
 */
export type StablecoinFiveDayCumulative = Readonly<{
  netFlowUsd: number
  percent: number
  /** 前一个完整 UTC 日的 5 日累计净流，用来判「符号翻转」。 */
  previousNetFlowUsd: number
}>

/** 判定只要这几格：总供给、1 日、7 日，加上可选的 5 日累计。多要一格，调用方就要多读一遍库。 */
export type StablecoinTriggerInput = Readonly<{
  /** 序列最后一天的总供给。它是百分比的分母；没有它，百分比无法自证。 */
  currentUsd: number
  change1dUsd?: number
  change1dPercent?: number
  change7dUsd?: number
  change7dPercent?: number
  /** 缺它就不判翻转（历史不够），其余两条照常。 */
  fiveDay?: StablecoinFiveDayCumulative
}>

/**
 * 命中记录。**不是信号**，只是「哪条规则、哪个方向、被哪个读数触发」——
 * 组装 `ModuleSignal` 是第②步的事，账本要用的是这里的三格读数。
 */
export type StablecoinTriggerHit = Readonly<{
  ruleId: StablecoinTriggerRuleId
  direction: StablecoinTriggerDirection
  severity: 'medium'
  readings: Readonly<{ currentUsd: number; netFlowUsd?: number; percent?: number }>
  /**
   * 这条是被哪把尺触发的。**进账本，不进读者可见文案**：
   * 「按百分比触发」与「按金额触发」是两个不同的事实，事后复核阈值时才分得清。
   */
  matchedBy: 'percent' | 'absolute' | 'flip'
}>

export const stablecoinTriggerPolicy = Object.freeze({
  version: 'marketIntelligenceCapitalStablecoinTriggerPolicy.v1',
  /** 严重度固定中档（用户 2026-11-28 定）。加高档要有第二条证据，还要改去重键契约。 */
  severity: 'medium',
  /** 三条单日突变：下行 −0.5% 或 −10 亿美元；上行 +0.3% 或 +10 亿美元。组合「或」。 */
  dailyJump: Object.freeze({
    outflowPercent: -0.5,
    inflowPercent: 0.3,
    outflowUsd: -1_000_000_000,
    inflowUsd: 1_000_000_000
  }),
  /**
   * 7 日趋势：下行 −1.5%、上行 +1.0%，组合「或（兜底式）」——
   * 相对值在场时只认相对值，**金额不是并列条件**，否则 −1.0% 配 −40 亿 会把一条「趋势还没成立」
   * 的日子叫醒。金额只在相对值缺席（窗口不足）时兜底。
   */
  flow7d: Object.freeze({
    outflowPercent: -1.5,
    inflowPercent: 1,
    outflowUsd: -3_000_000_000,
    inflowUsd: 3_000_000_000
  }),
  /**
   * 方向翻转：5 日累计符号反向，且翻转后幅度 ≥ 1%。**不设绝对兜底**——
   * 翻转本身已经是方向判据，再叠一个美元数会把「方向变了」与「量很大」混成一件。
   */
  directionFlip: Object.freeze({ minimumMagnitudePercent: 1 }),
  ruleIds: Object.freeze({
    dailyJump: 'stablecoin-daily-jump' as StablecoinTriggerRuleId,
    flow7d: 'stablecoin-flow-7d' as StablecoinTriggerRuleId,
    directionFlip: 'stablecoin-direction-flip' as StablecoinTriggerRuleId
  })
})

function finite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 0 不算方向：从 0 出发、或落到 0，都不叫翻转（否则「归零」会被当成突变）。 */
function signOf(value: number): -1 | 0 | 1 {
  if (value > 0) return 1
  if (value < 0) return -1
  return 0
}

function directionOfPercent(percent: number, outflowPercent: number, inflowPercent: number): StablecoinTriggerDirection | undefined {
  if (percent <= outflowPercent) return 'outflow'
  if (percent >= inflowPercent) return 'inflow'
  return undefined
}

function directionOfUsd(usd: number, outflowUsd: number, inflowUsd: number): StablecoinTriggerDirection | undefined {
  if (usd <= outflowUsd) return 'outflow'
  if (usd >= inflowUsd) return 'inflow'
  return undefined
}

function hit(
  ruleId: StablecoinTriggerRuleId,
  direction: StablecoinTriggerDirection,
  matchedBy: StablecoinTriggerHit['matchedBy'],
  readings: StablecoinTriggerHit['readings']
): StablecoinTriggerHit {
  return Object.freeze({
    ruleId,
    direction,
    severity: stablecoinTriggerPolicy.severity,
    readings: Object.freeze(readings),
    matchedBy
  })
}

/**
 * 一次判定，返回 0–3 条命中：一条规则一条，互不吞并。
 *
 * 同一天单日、7 日、翻转都成立时三条都会出来——它们的桶键不同，各算各的账；
 * 把它们合并成「最严重的一条」是产品口径，不是这里该做的决定（文档 §3 三行并列）。
 *
 * 顺序固定：单日 → 7 日 → 翻转。读者与账本看到的顺序因此是可复现的。
 */
export function decideStablecoinTriggers(input: StablecoinTriggerInput): readonly StablecoinTriggerHit[] {
  // 没有总供给就没有可自证的读数：百分比的分母缺了，任何一格都不该单独成立。
  if (!finite(input.currentUsd) || input.currentUsd <= 0) return []

  const hits: StablecoinTriggerHit[] = []
  const { dailyJump, flow7d, directionFlip } = stablecoinTriggerPolicy

  // 规则 1：单日 —— 百分比或金额，任一过。百分比优先（它是分母自洽的那把尺）。
  const dailyPercent = finite(input.change1dPercent)
    ? directionOfPercent(input.change1dPercent, dailyJump.outflowPercent, dailyJump.inflowPercent)
    : undefined
  const dailyUsd = finite(input.change1dUsd)
    ? directionOfUsd(input.change1dUsd, dailyJump.outflowUsd, dailyJump.inflowUsd)
    : undefined
  const dailyDirection = dailyPercent ?? dailyUsd
  if (dailyDirection !== undefined) {
    hits.push(hit(stablecoinTriggerPolicy.ruleIds.dailyJump, dailyDirection, dailyPercent ? 'percent' : 'absolute', {
      currentUsd: input.currentUsd,
      ...(finite(input.change1dUsd) ? { netFlowUsd: input.change1dUsd } : {}),
      ...(finite(input.change1dPercent) ? { percent: input.change1dPercent } : {})
    }))
  }

  // 规则 2：7 日 —— 相对值在场就只认相对值；只有它缺席（窗口不足）时才退金额兜底。
  if (finite(input.change7dPercent)) {
    const direction = directionOfPercent(input.change7dPercent, flow7d.outflowPercent, flow7d.inflowPercent)
    if (direction !== undefined) {
      hits.push(hit(stablecoinTriggerPolicy.ruleIds.flow7d, direction, 'percent', {
        currentUsd: input.currentUsd,
        ...(finite(input.change7dUsd) ? { netFlowUsd: input.change7dUsd } : {}),
        percent: input.change7dPercent
      }))
    }
  } else if (finite(input.change7dUsd)) {
    const direction = directionOfUsd(input.change7dUsd, flow7d.outflowUsd, flow7d.inflowUsd)
    if (direction !== undefined) {
      hits.push(hit(stablecoinTriggerPolicy.ruleIds.flow7d, direction, 'absolute', {
        currentUsd: input.currentUsd,
        netFlowUsd: input.change7dUsd
      }))
    }
  }

  // 规则 3：翻转 —— 符号反了，且翻转后的幅度够大。
  const fiveDay = input.fiveDay
  if (fiveDay !== undefined && finite(fiveDay.netFlowUsd) && finite(fiveDay.percent) && finite(fiveDay.previousNetFlowUsd)) {
    const previous = signOf(fiveDay.previousNetFlowUsd)
    const current = signOf(fiveDay.netFlowUsd)
    if (previous !== 0 && current !== 0 && previous !== current &&
      Math.abs(fiveDay.percent) >= directionFlip.minimumMagnitudePercent) {
      hits.push(hit(stablecoinTriggerPolicy.ruleIds.directionFlip, current > 0 ? 'inflow' : 'outflow', 'flip', {
        currentUsd: input.currentUsd,
        netFlowUsd: fiveDay.netFlowUsd,
        percent: fiveDay.percent
      }))
    }
  }

  return Object.freeze(hits)
}
