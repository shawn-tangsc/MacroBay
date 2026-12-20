import type { MarketAnalysisBriefingEntry } from './marketAnalysisTimelineViews'
import { isExactRecord, isExactRecordWithOptionals, isText } from '@platform/ai/analysis-run/read/marketAnalysisSanitizerPrimitives'

/** 日报那一栏的形状校验：不合法就整体读失败（不静默丢一条）。 */
export function sanitizeBriefingEntries(value: unknown): readonly MarketAnalysisBriefingEntry[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: MarketAnalysisBriefingEntry[] = []
  for (const entry of value) {
    if (!isExactRecordWithOptionals(entry, ['id', 'kind', 'status', 'occurredAt', 'eventGroupId', 'analysisRunId', 'summaryRef', 'safeTitle', 'safeExcerpt', 'version', 'runKey', 'category', 'briefingRef', 'failureCode'], [])) return undefined
    const ref = entry.briefingRef
    if (entry.kind !== 'briefing' || (entry.status !== 'published' && entry.status !== 'failed')) return undefined
    if (entry.category !== 'dailyBriefing' || entry.eventGroupId !== null || entry.analysisRunId !== null) return undefined
    if (!isText(entry.id) || !isText(entry.occurredAt) || !isText(entry.safeTitle) || entry.version !== 1) return undefined
    if (!isExactRecord(ref, ['editionDate', 'periodId']) || !isText(ref.editionDate) || !isText(ref.periodId)) return undefined
    out.push({
      id: entry.id, kind: 'briefing', status: entry.status, occurredAt: entry.occurredAt,
      eventGroupId: null, analysisRunId: null, summaryRef: null, safeTitle: entry.safeTitle,
      safeExcerpt: isText(entry.safeExcerpt) ? entry.safeExcerpt : null, version: 1,
      runKey: isText(entry.runKey) ? entry.runKey : String(entry.id), category: 'dailyBriefing',
      briefingRef: { editionDate: ref.editionDate, periodId: ref.periodId },
      failureCode: entry.failureCode === null || entry.failureCode === undefined ? null : (isText(entry.failureCode) ? entry.failureCode : null)
    })
  }
  return out
}
