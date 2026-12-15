import { isCanonicalTime, isExactRecord, isText, MAX_TEXT_LENGTH } from './marketAnalysisSanitizerPrimitives'
import type { MarketAnalysisSettingsView } from './marketAnalysisTimelineViews'

/**
 * 分析设置的形状校验（从 `marketAnalysisTimelineSanitizers` 抽出来：那份文件贴着行数门禁，
 * 这一块只服务设置一个读口，判据原样）。
 */
export function sanitizeSettings(value: unknown): MarketAnalysisSettingsView | undefined {
  if (!isExactRecord(value, ['enabled', 'providerId', 'modelId', 'updatedAt'])) return undefined
  // Empty model halves are a real state (nothing chosen yet), so they are strings, not "text".
  if (typeof value.enabled !== 'boolean' || typeof value.providerId !== 'string' || typeof value.modelId !== 'string' ||
    value.providerId.length > MAX_TEXT_LENGTH || value.modelId.length > MAX_TEXT_LENGTH || !isCanonicalTime(value.updatedAt)) return undefined
  return { enabled: value.enabled, providerId: value.providerId, modelId: value.modelId, updatedAt: value.updatedAt }
}
