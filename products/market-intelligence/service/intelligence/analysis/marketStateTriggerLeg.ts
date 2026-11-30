import {
  MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT, MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT
} from '../../../contracts/marketAnalysisContracts'
import { analysisValidationRules, type AnalysisRuleNotApplicable } from './analysisValidationRules'

/**
 * 市场状态档的「触发那条腿」：规则名 → 腿，腿 → 快照里算作这条腿读数的事实。
 *
 * 为什么需要这一层：市场状态有两条规则族（急动 `sharp-move-*`、区间破位 `range-break-*`），
 * 每条族按五条腿各发一个信号，规则名里带的就是腿。校验器要判「输出引用了触发那条腿的读数」，
 * 只能从规则名取腿——**不反查账本、不读正文**。
 *
 * 规则名的**写入方**仍是信号线（`sharpMoveRuleIds` / `rangeBreakRuleIds` / `readingChangeRuleIds`），
 * 这里是只读的第二份；两边必须逐字相等，由 `marketStateTriggerLeg.test.ts` 钉住——那边加腿、
 * 这边忘改，用例先红。
 */

/** 五条腿，与跨资产图的 `chartLines` 同一套名字。 */
export const marketStateTriggerLegs = Object.freeze(['index', 'btc', 'eth', 'dxy', 'gold'] as const)
export type MarketStateTriggerLeg = (typeof marketStateTriggerLegs)[number]

/**
 * 规则名 → 腿。
 *
 * `nasdaq` 是图上的 index 腿（纳斯达克 100）：真实指数与代币化代理都算这条腿的读数，
 * 名字沿用信号线的写法，不在这里另起一个。
 */
export const marketStateTriggerLegRuleIds: Readonly<Record<string, MarketStateTriggerLeg>> = Object.freeze({
  'sharp-move-nasdaq': 'index',
  'sharp-move-btc': 'btc',
  'sharp-move-eth': 'eth',
  'sharp-move-dxy': 'dxy',
  'sharp-move-gold': 'gold',
  'range-break-nasdaq': 'index',
  'range-break-btc': 'btc',
  'range-break-eth': 'eth',
  'range-break-dxy': 'dxy',
  'range-break-gold': 'gold'
})

/**
 * 两条**没有腿**的规则：它们判的是整体读数翻面 / 与给定读数对不上，不锚在一条腿的价位上。
 *
 * 它们不是「漏登记」：校验器对它们记「不适用」并给具名原因，不静默放过。
 */
export const marketStateRulesWithoutLeg = Object.freeze(['reading-flip', 'reading-no-match'] as const)

export type MarketStateTriggerLegReading =
  | Readonly<{ kind: 'leg'; leg: MarketStateTriggerLeg }>
  /** 这条规则本来就没有腿：不适用，要有具名原因。 */
  | Readonly<{ kind: 'no-leg' }>
  /** 规则名不认识：判不出腿，也要说出来（不猜）。 */
  | Readonly<{ kind: 'unknown' }>

/** 规则名（`signal.market-state.<ruleId>` 的第二段）→ 腿。 */
export function marketStateTriggerLegOf(ruleId: string): MarketStateTriggerLegReading {
  const leg = marketStateTriggerLegRuleIds[ruleId]
  if (leg !== undefined) return { kind: 'leg', leg }
  if ((marketStateRulesWithoutLeg as readonly string[]).includes(ruleId)) return { kind: 'no-leg' }
  return { kind: 'unknown' }
}

/**
 * 一条事实是不是某条腿的读数。
 *
 * 判据是**事实的身份**（域 + 主体），不是数值或文案：跨资产的价格收益事实按主体分腿
 * （`BTC` / `ETH` / 纳指的真实指数或代币化代理），美元与黄金是宏观域里各自的主体。
 */
/** 判身份只需要这两个字段：冻结证据里那份是 `AgentFact` 的窄视图，不为了一个判据放宽它。 */
export type MarketStateLegFactIdentity = Readonly<{ domain: string; subject: string }>

export function isMarketStateLegReadingFact(fact: MarketStateLegFactIdentity, leg: MarketStateTriggerLeg): boolean {
  switch (leg) {
    case 'btc': return fact.domain === 'cross-asset' && fact.subject === 'BTC'
    case 'eth': return fact.domain === 'cross-asset' && fact.subject === 'ETH'
    case 'index': return fact.domain === 'cross-asset' &&
      (fact.subject === MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT.symbol || fact.subject === MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT.symbol)
    case 'dxy': return fact.subject === 'usd-index'
    case 'gold': return fact.subject === 'gold'
  }
}

/** 某条腿在快照里的读数事实；一条都没有就回答空集（「缺少」由调用方按规则处理，不在这里编）。 */
export function marketStateLegReadingFacts<T extends MarketStateLegFactIdentity & Readonly<{ evidenceRefId: string | null }>>(
  facts: readonly T[],
  leg: MarketStateTriggerLeg
): readonly T[] {
  return facts.filter(fact => isMarketStateLegReadingFact(fact, leg))
}

/**
 * 这次运行该不该引用某条腿的读数、以及它到底引了没有（R44）。
 *
 * 三种结论都有名字：
 * - `cited`：论证区引用了这条腿的读数；
 * - `missing`：快照里有这条腿的读数，输出一个都没引用（detail 点名哪条腿）；
 * - `not-applicable`：这条规则本来没有腿 / 规则名不认得 / 快照里没有这条腿的读数——每条给具名原因。
 *
 * 「论证区」不算 `knownFacts`（那是登记）也不算顶层 `evidenceRefs`（那是清单）：同一原则见
 * `missingTriggerFocus`。只有引用进了「回答」，才算这次结论真的用了那条读数。
 */
export function marketStateTriggerLegVerdict(
  output: Readonly<{
    transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    marketReaction: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    directions: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  }>,
  facts: readonly (MarketStateLegFactIdentity & Readonly<{ evidenceRefId: string | null }>)[],
  trigger: Readonly<{ moduleId?: string | null; triggerKey: string }> | undefined
): Readonly<{ kind: 'cited' }>
  | Readonly<{ kind: 'missing'; leg: MarketStateTriggerLeg }>
  | Readonly<{ kind: 'not-applicable'; note: AnalysisRuleNotApplicable }> {
  // 别的线不受这条规则约束；没有触发来源（老运行）也不判。
  if (!trigger || trigger.moduleId !== 'market-state') return { kind: 'cited' }
  const prefix = 'signal.market-state.'
  const ruleId = trigger.triggerKey.startsWith(prefix) ? trigger.triggerKey.slice(prefix.length) : ''
  const reading = marketStateTriggerLegOf(ruleId)
  const rule = analysisValidationRules.marketStateWithoutTriggerLeg
  if (reading.kind === 'no-leg') return { kind: 'not-applicable', note: { rule, reasonCode: 'market-state-rule-has-no-leg' } }
  if (reading.kind === 'unknown') return { kind: 'not-applicable', note: { rule, reasonCode: 'market-state-rule-unknown' } }
  const legRefs = new Set(marketStateLegReadingFacts(facts, reading.leg).flatMap(fact => fact.evidenceRefId === null ? [] : [fact.evidenceRefId]))
  // 快照里根本没有这条腿的读数：不能拿「没引用」当模型的问题——缺少与读不到是两件事。
  if (legRefs.size === 0) return { kind: 'not-applicable', note: { rule, reasonCode: 'market-state-trigger-leg-facts-absent' } }
  const cited = new Set<string>([
    ...output.transmissionHypotheses.flatMap(claim => claim.evidenceRefIds),
    ...output.marketReaction.flatMap(claim => claim.evidenceRefIds),
    ...output.supportingEvidence.map(claim => claim.evidenceRefId),
    ...output.counterEvidence.map(claim => claim.evidenceRefId),
    ...output.directions.flatMap(entry => entry.evidenceRefIds),
    ...output.nextCatalysts.flatMap(claim => claim.evidenceRefIds)
  ])
  return [...legRefs].some(ref => cited.has(ref)) ? { kind: 'cited' } : { kind: 'missing', leg: reading.leg }
}
