import { registerMetricSourceParser } from '@capabilities/data-sources'

import { parseBinanceSpotMarketPayload } from './sources/binanceSpotMarketParser'
import { parseCoingeckoGlobalPayload } from './sources/coingeckoMarketParser'

/** 采集侧端口绑定（原产品 `application/dataSourcePortBindings.ts`）：本包拥有的源项的解析器。 */
export function installMarketWatchDataSourcePorts(): void {
  registerMetricSourceParser('coingecko-market', (payload, config) =>
    parseCoingeckoGlobalPayload(payload, config))
  registerMetricSourceParser('binance-spot-market', (payload, config) =>
    parseBinanceSpotMarketPayload(payload, config))
}
