import type { MarketAnalysisTimelineEntry } from './marketAnalysisTimelineViews'

/**
 * 时间轴那一行新增的两个可选字段的清洗：**四段正文**与**芯片置信度**。
 *
 * 从 `marketAnalysisTimelineSanitizers` 抽出来：那份文件贴着 500 行门禁，而这两段自身语义
 * 完整（形状坏就整块不出现，退回一句摘要；不把整行判成读不到——旧主进程本来就不带它们）。
 */
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

/** 四段正文：每条都必须是非空字符串，最多四条；脏值整条丢掉，不拼半截。 */
export function sanitizeNarrativeSections(value: unknown): Readonly<{ narrativeSections?: readonly string[] }> {
  if (!Array.isArray(value)) return {}
  const sections = value.filter((section): section is string => isText(section)).slice(0, 4)
  return sections.length === 0 ? {} : { narrativeSections: sections }
}

/** 置信度只认三档：别的值当没带，不猜。 */
export function sanitizeConfidence(value: unknown): Readonly<{ narrativeConfidence?: MarketAnalysisTimelineEntry['narrativeConfidence'] }> {
  return value === '高' || value === '中' || value === '低' ? { narrativeConfidence: value } : {}
}
