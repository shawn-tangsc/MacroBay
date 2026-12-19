/**
 * G11-1 阶段 1：产品装配处把旧实现绑定到 data-sources 的注册端口。
 *
 * 文件尚未搬进能力包，这里从各能力的公开入口（迁移中转发旧实现）取函数，按 source id 注册；
 * 之后能力包建好 manifest 时删掉对应绑定即可。行为与端口化前逐项相同。
 */
import {
  isZeroXRouterSource,
  registerDerivedReleaseCalendar,
  registerMetricFetchTargetsResolver,
  registerMetricSourceParser,
  registerSourceConfigParser,
  type IntelligenceCollectionPreset
} from '@capabilities/data-sources'
import {
  BLS_RELEASE_CALENDAR_CAVEAT,
  resolveBlsReleaseTime
} from '@capabilities/event-watch/browser'
import { parseBinanceFundingRatePayload, registerSentimentBucketPolicy } from '@capabilities/derivatives'
import { fearGreedSnapshotPolicy } from '../../../contracts/intelligenceQueryContracts'
import {
  cryptoEtfRefreshSchedulePolicy,
  parseDefillamaTvlPayload
} from '@capabilities/funds-ledger'
import {
  isMacroSourceAdapterConfig,
  parseBeaEconomicSeriesPayload,
  parseBlsEconomicSeriesPayload,
  parseFredRatesLiquidityPayload,
  parseTreasuryFiscalDataPayload,
  resolveMacroMetricFetchTargets
} from '@capabilities/macro-research'
import { parseAlternativeFearGreedPayload } from '@capabilities/sentiment'
import { parseBinanceSpotMarketPayload, parseCoingeckoGlobalPayload } from '@capabilities/market-watch'
import { installLegacyCalendarPorts } from './calendarPortBindings'
import { registerLegacyOptionsExpiryWritePort } from './optionSkewPortBindings'

const MACRO_POLLING_INTERVAL_SEC: Readonly<Record<IntelligenceCollectionPreset, number | undefined>> = Object.freeze({
  manual: undefined,
  balanced: 6 * 60 * 60,
  frequent: 2 * 60 * 60
})

export function installLegacyDataSourcePorts(): void {
  registerDerivedReleaseCalendar({
    resolveReleaseTime: resolveBlsReleaseTime,
    caveat: BLS_RELEASE_CALENDAR_CAVEAT
  })
  registerMetricSourceParser('alternative-fear-greed', (payload, config) =>
    parseAlternativeFearGreedPayload(payload, config))
  registerMetricSourceParser('coingecko-market', (payload, config) =>
    parseCoingeckoGlobalPayload(payload, config))
  registerMetricSourceParser('defillama-tvl', (payload, config) =>
    parseDefillamaTvlPayload(payload, config))
  registerMetricSourceParser('binance-spot-market', (payload, config) =>
    parseBinanceSpotMarketPayload(payload, config))
  registerMetricSourceParser('binance-futures-positioning', (payload, config) => {
    const metricType = String(config.adapterConfig.metricType ?? 'funding-rate')
    if (metricType !== 'funding-rate') {
      throw new Error(`binance-futures-positioning: unsupported metric type ${metricType}`)
    }
    return parseBinanceFundingRatePayload(payload, config)
  })
  // 驾驶舱的情绪五档边界归 sentiment：能力包只收注入的档位策略，不自己写 24/49/50/74/100。
  registerSentimentBucketPolicy({
    minimum: fearGreedSnapshotPolicy.score.minimum,
    maximum: fearGreedSnapshotPolicy.score.maximum,
    buckets: fearGreedSnapshotPolicy.buckets
  })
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

installLegacyDataSourcePorts()
installLegacyCalendarPorts()
registerLegacyOptionsExpiryWritePort()
