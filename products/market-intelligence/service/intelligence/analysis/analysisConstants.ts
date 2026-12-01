import { MARKET_ANALYSIS_CONTRACT_POLICY } from '../../../contracts/marketAnalysisContracts'

export const marketAnalysisValidationPolicy = Object.freeze({
  owner: 'market-intelligence.analysis-output-validator',
  schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
  maximumFieldCharacters: MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelFieldCharacters,
  maximumOutputBytes: MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelOutputBytes,
  maximumCollectionItems: MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems,
  scenarioHorizons: ['0-15m', '15m-2h', '2h-24h', '1d-3d'] as const,
  /**
   * Operation directions: one entry per horizon, each with a direction term, a one-line rationale,
   * a confidence and the evidence it rests on.
   */
  directionHorizons: ['short', 'medium', 'long'] as const,
  /** What each horizon means, as the prompt states it and the reader reads it. */
  directionWindows: Object.freeze({ short: '0-24 小时', medium: '1-7 天', long: '1-4 周' }),
  /**
   * The five direction terms, mirrored from the renderer's `analysisConclusionDirectionPolicy`.
   * The service keeps its own copy because the renderer's policy lives in the desktop layer; a
   * parity test keeps the two lists identical.
   */
  directionTerms: ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const,
  /**
   * 语言无关的方向 key。模型输出、结构化结论和存储都用它；中文术语只用于读旧结论。
   */
  analysisDirectionKeys: ['bullish', 'bearish', 'range', 'undecided', 'mixed'] as const,
  /**
   * 三周期**操作方向**只许这三档（R44）。
   *
   * `undecided`（暂不判断）与 `mixed`（信号冲突）是「这次没给出方向」，作为总判断合法，作为
   * 「下一日 / 下一周 / 下一月怎么做」就是留白——读者要的是操作方向，空白不是建议。
   * 与 `analysisDirectionKeys` 分开：总判断仍是五档。
   */
  directionAdviceKeys: ['bullish', 'bearish', 'range'] as const,
  directionConfidences: ['low', 'medium', 'high'] as const,
  modelPredictionStatus: 'pending' as const
})

/**
 * 「能不能进价格反应」只问两件事：**这是不是价格读数**、**它新不新鲜**。
 *
 * 可比性曾经也是准入门槛：曲线有缺口的价格收益被标 `not-comparable`，于是被整块禁掉，引用它的
 * 输出再被 `ineligible-market-reaction` 整份拒。但跨资产采集有 41–42% 的时刻数据不完整（写入
 * 停摆后补采，见 2026-11-30 的实测），这条门槛长期把最核心的价格事实挡在门外，16:13 那次不是
 * 偶发。所以现在拆成两问：
 *
 * - **准入**：是不是价格读数（metric 属于 `price-return-*`）+ 是否新鲜。费率、持仓名义额与变化、
 *   恐惧贪婪、ETF、稳定币、日历都不带这个前缀，照旧进不了这一块。
 * - **限定**：覆盖率不足的价格事实仍可引用，但**必须一并说明**该窗口数据有缺口、读数可能失真
 *   （提示词写成要求；这是读者的知情权，不是句式）。
 */
export const marketReactionEvidencePolicy = Object.freeze({
  /** 价格收益类度量的前缀：只有这一类事实是「价格反应」。 */
  priceMetricPrefix: 'price-return',
  requiredFreshness: 'fresh' as const,
  /** 覆盖率不足的取值：准入照旧通过，引用时要说明缺口。 */
  incompleteCoverage: 'not-comparable' as const
})

/**
 * The facts a market reaction may cite.
 *
 * One predicate, read by both the validator and the prompt; the prompt now marks every fact with the
 * answer instead of handing over an id list to compare against.
 */
export function isMarketReactionFact(fact: Readonly<{ metric: string; freshness: string }>): boolean {
  return fact.metric.startsWith(marketReactionEvidencePolicy.priceMetricPrefix) &&
    fact.freshness === marketReactionEvidencePolicy.requiredFreshness
}

/**
 * 这条价格事实的窗口覆盖率不足（读数仍是这个窗口的，但曲线有缺口）。
 *
 * 准入不看它（`isMarketReactionFact` 已经放行），它决定提示词要不要要求模型在引用时说明缺口。
 */
export function marketReactionFactCoverageIncomplete(fact: Readonly<{ comparability: string }>): boolean {
  return fact.comparability === marketReactionEvidencePolicy.incompleteCoverage
}

export const marketAnalysisUnsafeOutputPolicy = Object.freeze({
  owner: 'market-intelligence.analysis-output-validator',
  /** Replaces a matched pattern in place, so a usable conclusion survives. */
  redactionToken: '[已移除]',
  prohibitedPatterns: [
    /(?:https?:\/\/|www\.)/iu,
    /(?:^|\s)(?:\/?[\w.-]+\/){2,}[\w.-]+/u,
    /\b(?:api[_\-\s]*key|authorization|bearer|token|secret|password|provider[_\-\s]*(?:body|error))\b/iu
  ] as const
})
