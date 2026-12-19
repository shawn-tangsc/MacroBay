/**
 * macro-research 能力（辰龙 · 宏观研究所）的公开入口。
 *
 * 主进程/服务的唯一运行时入口：只导出服务与契约（不导出 `.tsx`/CSS；渲染层走 `./ui` 与 `./browser`）。
 * 声明与角色数据也经这里转出，产品与平台只当数据读。
 *
 * 迁移中（W3 第①层 · 契约/声明）：G11-3 的四个宏观 parser、取数目标、适配配置与源健康仍从
 * data-sources 转发，G11-3 随第④层搬入后改为本包直出；宏观序列半等子鼠 W2 拆完后再接。
 */
export { macroResearchCapabilityManifest, type MacroResearchCapabilityManifest } from './capability.manifest'
export {
  MACRO_RESEARCH_DRAGON_AGENT_ID,
  macroResearchAgentDeclarations,
  type MacroResearchAgentDeclaration
} from './agents/roles'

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
export { evaluateMacroRules } from '@capabilities/intelligence'
