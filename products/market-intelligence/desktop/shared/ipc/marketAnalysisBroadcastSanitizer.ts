import { marketAnalysisBroadcastTiers, type MarketAnalysisBroadcastAttempt, type MarketAnalysisBroadcastEntry } from './marketAnalysisTimelineViews'
import { isCanonicalTime, isExactRecord, isExactRecordWithOptionals, isText, isTextArray } from '@platform/ai/analysis-run/read/marketAnalysisSanitizerPrimitives'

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

/**
 * 播报尝试那一栏（复盘用）的形状校验（Chief 2026-12-09）。
 *
 * 与已发布那一栏同一条规矩：有一条坏行就整栏当「读不到」，不许悄悄跳过一条——
 * 复盘要回答「哪一场失败了、为什么」，静默丢一条正是把失败的那一场抹掉。
 *
 * 与已发布那一栏一样，档位认不出时落 `other` 而不是丢掉整行：档位不是这一行的身份。
 */
export function sanitizeBroadcastAttemptEntries(value: unknown): readonly MarketAnalysisBroadcastAttempt[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: MarketAnalysisBroadcastAttempt[] = []
  for (const entry of value) {
    if (!isExactRecord(entry, ['id', 'occurredAt', 'triggerMode', 'tier', 'scheduledAt', 'itemCount', 'items', 'summary', 'submitState', 'failureCode'])) return undefined
    if (!isText(entry.id) || !isCanonicalTime(entry.occurredAt) || !isText(entry.scheduledAt)) return undefined
    if (entry.triggerMode !== 'manual' && entry.triggerMode !== 'auto') return undefined
    if (!marketAnalysisBroadcastTiers.includes(entry.tier as never)) return undefined
    if (typeof entry.itemCount !== 'number' || !Number.isSafeInteger(entry.itemCount) || entry.itemCount < 0) return undefined
    // 对象名逐条过：条数算「等 N 条」，先截断再数就会报错数。
    if (!isTextArray(entry.items)) return undefined
    if (entry.summary !== null && !isText(entry.summary)) return undefined
    if (entry.submitState !== 'delivered' && entry.submitState !== 'failed') return undefined
    if (entry.failureCode !== null && !isText(entry.failureCode)) return undefined
    out.push(Object.freeze({
      id: entry.id,
      occurredAt: entry.occurredAt,
      triggerMode: entry.triggerMode,
      tier: entry.tier as MarketAnalysisBroadcastAttempt['tier'],
      scheduledAt: entry.scheduledAt,
      itemCount: entry.itemCount,
      items: Object.freeze([...entry.items]),
      summary: entry.summary as string | null,
      submitState: entry.submitState,
      failureCode: entry.failureCode as string | null
    }))
  }
  return Object.freeze(out)
}
