/**
 * macro-research 能力（辰龙 · 宏观研究所）的公开入口。
 *
 * 迁移中（G11-1 阶段 1）：目录先建，公开入口暂转发 data-sources 中的旧实现；
 * G11-3 搬入实际文件后改为直接导出。manifest 与 lead agent 后补。
 */
export {
  parseBeaEconomicSeriesPayload
} from '../data-sources/adapters/metricParsers/beaEconomicSeriesParser'
export {
  parseBlsEconomicSeriesPayload
} from '../data-sources/adapters/metricParsers/blsEconomicSeriesParser'
export {
  parseFredRatesLiquidityPayload,
  readFredObservations
} from '../data-sources/adapters/metricParsers/fredRatesLiquidityParser'
export {
  parseTreasuryFiscalDataPayload,
  readTreasuryTgaCloses
} from '../data-sources/adapters/metricParsers/treasuryFiscalDataParser'
export {
  resolveMacroMetricFetchTargets,
  resolveMacroProbeTarget
} from '../data-sources/adapters/resolveMacroMetricFetchTargets'
export {
  isMacroRequestMode,
  isMacroSourceAdapterConfig,
  macroDefaultFreshnessWindowMs,
  type MacroComparisonBasis,
  type MacroMetricKind,
  type MacroRequestMode,
  type MacroSeriesDefinition,
  type MacroSourceAdapterConfig,
  type MacroTreasuryEndpointDefinition
} from '../data-sources/schema/macroMetricAdapterConfig'
export {
  DEFAULT_SOURCE_FRESHNESS_MS,
  isSourceStaleAsOf,
  readMacroReleaseCadence,
  resolveMacroFreshnessWindowMs
} from '../data-sources/application/macroSourceHealth'
export { evaluateMacroRules } from '../data-sources/application/impactRules/macroImpactRules'
