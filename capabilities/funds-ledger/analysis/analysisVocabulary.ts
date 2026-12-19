import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** ETF 资金流与稳定币数据系列的中文词。 */
export const fundsLedgerAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    'etf-net-flow-usd': 'ETF 净流入',
    'etf-net-flow-3d-usd': 'ETF 3 日累计净流入',
    'etf-net-flow-5d-usd': 'ETF 5 日累计净流入',
    'etf-net-flow-20d-usd': 'ETF 20 日累计净流入'
  }),
  subject: Object.freeze({ stablecoins: '稳定币' }),
  term: Object.freeze({ stablecoins: '稳定币' }),
  caveat: Object.freeze({ 'etf-unavailable': 'ETF 数据不可用' })
}) satisfies MarketAnalysisVocabularyFragment
