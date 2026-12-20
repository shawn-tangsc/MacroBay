/** 产品旧路径转发壳（application 第六批）：宏观来源与序列元数据已迁入 `capabilities/macro-research/application/macroSourceCatalogMetadata.ts`，纯值经 `@capabilities/macro-research/browser` 转出；到期随旧路径清理批删除。 */
export {
  BEA_MACRO_ADAPTER_CONFIG,
  BEA_MACRO_SERIES,
  BLS_MACRO_ADAPTER_CONFIG,
  BLS_MACRO_SERIES,
  FRED_MACRO_ADAPTER_CONFIG,
  FRED_MACRO_SERIES,
  FRED_RATES_WINDOW_OBSERVATIONS,
  MACRO_SOURCE_IDS,
  TREASURY_MACRO_ADAPTER_CONFIG,
  TREASURY_MACRO_ENDPOINTS,
  isMacroSourceId,
  macroAdapterConfigForSource,
  type MacroSourceId
} from '@capabilities/macro-research/browser'
