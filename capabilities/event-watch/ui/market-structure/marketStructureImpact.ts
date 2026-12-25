import { marketStructureRuleIdOfEventKey } from '@capabilities/event-watch/browser'

/**
 * 市场结构日固定解读（用户 2026-12-26 定稿）：只写机制、影响对象与时点，不写方向判断，
 * 没有可验证统计就不写倍数与样本；不调用模型，每次打开逐字相同。
 */
export const marketStructureImpactCopyBase = 'pages.intelligence.portal.calendar.marketStructure.impact'

const IMPACT_KEY_BY_RULE: Readonly<Record<string, string>> = Object.freeze({
  'market.quad-witching': 'quadWitching',
  'market.index-rebalance-quarterly': 'indexRebalanceQuarterly',
  'market.index-rebalance-annual': 'indexRebalanceAnnual',
  'market.index-reconstitution-annual': 'indexReconstitutionAnnual',
  'market.index-rebalance-mid-quarter': 'indexRebalanceMidQuarter'
})

export type MarketStructureImpactCopy = Readonly<{
  ruleId: string
  title: string
  line: string
}>

export function marketStructureImpactOf(
  eventNameKey: string | undefined,
  resolveKey: (key: string) => string
): MarketStructureImpactCopy | undefined {
  const ruleId = marketStructureRuleIdOfEventKey(eventNameKey)
  if (ruleId === undefined) return undefined
  const key = IMPACT_KEY_BY_RULE[ruleId]
  if (key === undefined) return undefined
  return {
    ruleId,
    title: resolveKey(`${marketStructureImpactCopyBase}.title`),
    line: resolveKey(`${marketStructureImpactCopyBase}.${key}`)
  }
}
