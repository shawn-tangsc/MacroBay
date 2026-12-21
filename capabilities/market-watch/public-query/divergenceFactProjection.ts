import { fact } from '@capabilities/shared-contracts'
import type { AgentFact, AnalysisDomain } from '@capabilities/briefing/browser'
import type { MarketDivergenceResult } from '../contracts/marketDivergence'

const DIVERGENCE_ANCHOR_SOURCE: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
}

/**
 * One fact per diverging pair, in the domain of the leg that defines its window.
 *
 * The value is the pair's direction (`bearish` / `bullish` / `unpriced`), not a number: the two
 * readings that produced it are already facts of their own, and the new information is that they
 * point opposite ways. `identityFromEventOnly` keeps a re-run of the same day from reading as a
 * new fact each time.
 */
export function pushDivergenceFacts(
  domain: AnalysisDomain,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact[],
  pairs: readonly string[]
): number {
  if (!divergence || divergence.state !== 'available') return 0
  // An unusual reading is handed to the written analysis: the card publishes the rule answer, and
  // the page's AI summary is the only place a model explains it.
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null, 'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null, DIVERGENCE_ANCHOR_SOURCE[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}
