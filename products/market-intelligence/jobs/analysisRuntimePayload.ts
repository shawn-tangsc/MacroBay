/**
 * 产品薄装配：分析运行时载荷读取机制已迁入
 * `@platform/ai/analysis-run/run/analysisRuntimePayload`；这里只保留本产品的域词表与
 * 「没有标签时按来源 id 兜底」的启发式（`funding` / `stablecoin` / `router`）。
 */
import type { AnalysisDomain } from '@capabilities/briefing/browser'
import {
  readCanonicalAsOf as platformReadCanonicalAsOf,
  readSignificanceSignals as platformReadSignificanceSignals,
  readString as platformReadString,
  resolveItemDomain as platformResolveItemDomain,
  safeJson as platformSafeJson,
  type ItemDomainResolution,
  type ItemDomainResolutionRules
} from '@platform/ai/analysis-run/run/analysisRuntimePayload'

export type { ItemDomainResolution }

export const readSignificanceSignals = platformReadSignificanceSignals
export const readString = platformReadString
export const safeJson = platformSafeJson
export const readCanonicalAsOf = platformReadCanonicalAsOf

const itemDomainRules: ItemDomainResolutionRules<AnalysisDomain> = {
  domains: ['macro', 'capital', 'sentiment', 'funding', 'cross-asset'],
  fallbackDomainOf: (sourceId) => {
    // 没有标签（或标签不是分析域）时，来源 id 是仅剩的可信事实：资金面与稳定币这两条按它兜。
    if (sourceId.includes('funding')) return 'funding'
    if (sourceId.includes('stablecoin') || sourceId.includes('router')) return 'capital'
    return undefined
  }
}

export function resolveItemDomain(value: unknown, sourceId: string): ItemDomainResolution<AnalysisDomain> {
  return platformResolveItemDomain(value, sourceId, itemDomainRules)
}
