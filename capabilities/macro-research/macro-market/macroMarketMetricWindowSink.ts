import type { MacroMarketStore } from '@capabilities/market-watch'
import { createTreasuryTgaHistorySink } from './treasuryTgaHistory'
import { createFredRatesHistorySink } from '../macro-rates/fredRatesHistory'

/**
 * 日频收盘进 `macro_market_points` 的总出口。
 *
 * 两个源、同一张表、同一套「一天一个点、缺一天没有行」的规则；分开写两个 sink 是因为每个源
 * 自己决定哪些行算一条读数。这里只做分发，不解释任何一方的 payload——pipeline 的
 * `onMetricWindow` 只有一个口，多一个日频源就在这里多一行，不许在下游各接一次。
 */
export function createMacroMarketMetricWindowSink(deps: Readonly<{
  store: Pick<MacroMarketStore, 'append'>
  now?: () => number
}>) {
  const fredRates = createFredRatesHistorySink(deps)
  const treasuryTga = createTreasuryTgaHistorySink(deps)
  return (input: Readonly<{ sourceId: string; payloadBody?: string; payloadMetaJson?: string }>): void => {
    fredRates(input)
    treasuryTga(input)
  }
}
