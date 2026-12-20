/** 产品旧路径转发壳（application 第二批）：AI 分析开关已迁入 `platform/settings/store/marketAnalysisSettings.ts`；到期随旧路径清理批删除。 */
export {
  applyMarketAnalysisSettingsPatch,
  createDefaultMarketAnalysisSettings,
  isMarketAnalysisEnabled,
  marketAnalysisSettingsPolicy,
  normalizeMarketAnalysisSettings,
  type MarketAnalysisSettings,
  type MarketAnalysisSettingsPatch
} from '@platform/settings/store/marketAnalysisSettings'
