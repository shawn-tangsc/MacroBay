/** 产品旧路径转发壳（application 第二批）：分析开关存储已迁入 `platform/settings/store/marketAnalysisSettingsStore.ts`；到期随旧路径清理批删除。 */
export {
  createInMemoryMarketAnalysisSettingsStorage,
  createMarketAnalysisSettingsJsonStorage,
  createMarketAnalysisSettingsStore,
  type MarketAnalysisSettingsStorage,
  type MarketAnalysisSettingsStore
} from '@platform/settings/store/marketAnalysisSettingsStore'
