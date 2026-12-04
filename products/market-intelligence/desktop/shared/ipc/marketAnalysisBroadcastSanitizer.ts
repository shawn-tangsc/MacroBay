import { marketAnalysisBroadcastTiers, type MarketAnalysisBroadcastEntry } from './marketAnalysisTimelineViews'
import { isExactRecord, isExactRecordWithOptionals, isText } from './marketAnalysisSanitizerPrimitives'

/**
 * 日历播报那一栏的形状校验：不合法就整体读失败（不静默丢一条）。
 *
 * 与日报那一栏同一条规矩——**缺席＝读不到，空数组＝这段确实没有播报**；一条坏行不许被悄悄跳过，
 * 那会让读者以为那一次播报没发生过。
 */
export function sanitizeBroadcastEntries(value: unknown): readonly MarketAnalysisBroadcastEntry[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: MarketAnalysisBroadcastEntry[] = []
  for (const entry of value) {
    if (!isExactRecordWithOptionals(entry, ['id', 'kind', 'status', 'occurredAt', 'eventGroupId', 'analysisRunId', 'summaryRef', 'safeTitle', 'safeExcerpt', 'version', 'runKey', 'category', 'broadcastRef'], [])) return undefined
    const ref = entry.broadcastRef
    if (entry.kind !== 'broadcast' || entry.status !== 'published') return undefined
    if (entry.category !== 'calendarBroadcast' || entry.eventGroupId !== null || entry.analysisRunId !== null) return undefined
    if (!isText(entry.id) || !isText(entry.occurredAt) || !isText(entry.safeTitle) || entry.version !== 1) return undefined
    if (!isExactRecord(ref, ['scheduledAt', 'triggerMode', 'tier', 'itemCount']) || !isText(ref.scheduledAt)) return undefined
    if (ref.triggerMode !== 'manual' && ref.triggerMode !== 'auto') return undefined
    if (!marketAnalysisBroadcastTiers.includes(ref.tier as never)) return undefined
    if (typeof ref.itemCount !== 'number' || !Number.isSafeInteger(ref.itemCount) || ref.itemCount < 0) return undefined
    out.push({
      id: entry.id, kind: 'broadcast', status: 'published', occurredAt: entry.occurredAt,
      eventGroupId: null, analysisRunId: null, summaryRef: null, safeTitle: entry.safeTitle,
      safeExcerpt: isText(entry.safeExcerpt) ? entry.safeExcerpt : null, version: 1,
      runKey: isText(entry.runKey) ? entry.runKey : String(entry.id), category: 'calendarBroadcast',
      broadcastRef: Object.freeze({
        scheduledAt: ref.scheduledAt,
        triggerMode: ref.triggerMode,
        tier: ref.tier as MarketAnalysisBroadcastEntry['broadcastRef']['tier'],
        itemCount: ref.itemCount
      })
    })
  }
  return out
}
