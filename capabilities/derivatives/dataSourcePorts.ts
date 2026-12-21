import { registerMetricSourceParser } from '@capabilities/data-sources'

import { parseBinanceFundingRatePayload } from './sources/binanceFuturesPositioningParser'

/** 采集侧端口绑定（原产品 `application/dataSourcePortBindings.ts`）：本包拥有的源项的解析器。 */
export function installDerivativesDataSourcePorts(): void {
  registerMetricSourceParser('binance-futures-positioning', (payload, config) => {
    const metricType = String(config.adapterConfig.metricType ?? 'funding-rate')
    if (metricType !== 'funding-rate') {
      throw new Error(`binance-futures-positioning: unsupported metric type ${metricType}`)
    }
    return parseBinanceFundingRatePayload(payload, config)
  })
}
