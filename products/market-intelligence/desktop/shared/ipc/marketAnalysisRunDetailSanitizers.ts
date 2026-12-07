/**
 * Owner: products/market-intelligence/desktop/shared/ipc。
 *
 * 运行详情里「数据来源」与「触发证据」两栏的清洗：从 `marketAnalysisTimelineSanitizers` 抽出来
 * （那份文件贴着体积门禁）。判据不变，只是换了文件：
 *
 * - 数据来源：只留 `sourceId` + `label` 都非空的，按 `sourceId` 去重；`registered` 缺省按
 *   「没登记」——老记录没有这个键就标出来，不默认它登记过。
 * - 触发证据：`ruleId` 与数值表都空就整栏不出现；数值只要有限数。
 */
import type { MarketAnalysisTimelineDetail } from './marketAnalysisTimelineViews'

export function sanitizeDataSources(value: unknown): NonNullable<MarketAnalysisTimelineDetail['run']['dataSources']> | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Map<string, { label: string; registered: boolean }>()
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as { sourceId?: unknown; label?: unknown; registered?: unknown }
    const sourceId = typeof record.sourceId === 'string' ? record.sourceId.trim() : ''
    const label = typeof record.label === 'string' ? record.label.trim() : ''
    if (sourceId.length === 0 || label.length === 0 || seen.has(sourceId)) continue
    // `registered` 缺省按「没登记」处理：老记录没有这个键，界面就标出来，而不是默认它登记过。
    seen.set(sourceId, { label, registered: record.registered === true })
  }
  return seen.size === 0
    ? undefined
    : [...seen].map(([sourceId, value]) => ({ sourceId, ...value }))
}

export function sanitizeTriggerEvidence(value: unknown): NonNullable<MarketAnalysisTimelineDetail['run']['triggerEvidence']> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as { ruleId?: unknown; values?: unknown }
  const values: Record<string, number> = {}
  if (typeof record.values === 'object' && record.values !== null) {
    for (const [key, entry] of Object.entries(record.values as Record<string, unknown>)) {
      if (typeof entry === 'number' && Number.isFinite(entry)) values[key] = entry
    }
  }
  const ruleId = typeof record.ruleId === 'string' && record.ruleId.length > 0 ? record.ruleId : undefined
  if (ruleId === undefined && Object.keys(values).length === 0) return undefined
  return { ...(ruleId === undefined ? {} : { ruleId }), values }
}

