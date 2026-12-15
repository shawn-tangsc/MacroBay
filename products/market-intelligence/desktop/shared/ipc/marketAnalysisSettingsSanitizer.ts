import { isCanonicalTime, isExactRecord } from './marketAnalysisSanitizerPrimitives'
import type { MarketAnalysisSettingsView } from './marketAnalysisTimelineViews'

/**
 * 分析设置的形状校验（从 `marketAnalysisTimelineSanitizers` 抽出来：那份文件贴着行数门禁，
 * 这一块只服务设置一个读口，判据原样）。
 */
export function sanitizeSettings(value: unknown): MarketAnalysisSettingsView | undefined {
  if (!isExactRecord(value, ['enabled', 'updatedAt'])) return undefined
  if (typeof value.enabled !== 'boolean' || !isCanonicalTime(value.updatedAt)) return undefined
  return { enabled: value.enabled, updatedAt: value.updatedAt }
}
