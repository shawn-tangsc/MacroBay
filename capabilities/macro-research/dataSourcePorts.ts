import {
  isZeroXRouterSource,
  registerMetricFetchTargetsResolver,
  registerMetricSourceParser,
  registerSourceConfigParser,
  type IntelligenceCollectionPreset
} from '@capabilities/data-sources'
import { cryptoEtfRefreshSchedulePolicy } from '@capabilities/funds-ledger'

import { parseBeaEconomicSeriesPayload } from './adapters/metricParsers/beaEconomicSeriesParser'
import { parseBlsEconomicSeriesPayload } from './adapters/metricParsers/blsEconomicSeriesParser'
import { parseFredRatesLiquidityPayload } from './adapters/metricParsers/fredRatesLiquidityParser'
import { parseTreasuryFiscalDataPayload } from './adapters/metricParsers/treasuryFiscalDataParser'
import { resolveMacroMetricFetchTargets } from './adapters/resolveMacroMetricFetchTargets'
import { isMacroSourceAdapterConfig } from './schema/macroMetricAdapterConfig'

const MACRO_POLLING_INTERVAL_SEC: Readonly<Record<IntelligenceCollectionPreset, number | undefined>> = Object.freeze({
  manual: undefined,
  balanced: 6 * 60 * 60,
  frequent: 2 * 60 * 60
})

/** 采集侧端口绑定（原产品 `application/dataSourcePortBindings.ts`）：本包拥有的源项的解析器与配置解析器。 */
export function installMacroResearchDataSourcePorts(): void {
  registerMetricSourceParser('bls-economic-series', (payload, config) =>
    parseBlsEconomicSeriesPayload(payload, config))
  registerMetricSourceParser('bea-economic-series', (payload, config) =>
    parseBeaEconomicSeriesPayload(payload, config))
  registerMetricSourceParser('fred-rates-liquidity', (payload, config, payloadMeta) =>
    parseFredRatesLiquidityPayload(payload, config, payloadMeta?.seriesId))
  registerMetricSourceParser('treasury-fiscal-data', (payload, config, payloadMeta) =>
    parseTreasuryFiscalDataPayload(payload, config, payloadMeta?.metricKey))

  registerMetricFetchTargetsResolver((config) =>
    isMacroSourceAdapterConfig(config.adapterConfig)
      ? { targets: resolveMacroMetricFetchTargets(config) }
      : undefined)

  registerSourceConfigParser(({ definition, profile }) => {
    if (!isMacroSourceAdapterConfig(definition.adapterConfig)) return undefined
    const collectionPreset = profile.collectionPreset ?? definition.defaultCollectionPreset
    return { collectionPreset, pollingIntervalSec: MACRO_POLLING_INTERVAL_SEC[collectionPreset] }
  })
  registerSourceConfigParser(({ definition, profile, hasCredential }) => {
    const usesFixedEtfRefreshSchedule = (definition.sourceId === cryptoEtfRefreshSchedulePolicy.sourceId
      || isZeroXRouterSource(definition.sourceId)) && profile.enabled && hasCredential
    if (!usesFixedEtfRefreshSchedule) return undefined
    return {
      collectionPreset: cryptoEtfRefreshSchedulePolicy.collectionPreset,
      pollingIntervalSec: cryptoEtfRefreshSchedulePolicy.intervalSeconds
    }
  })
}
