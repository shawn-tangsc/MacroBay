import type { AnalysisDomain } from './analysisDomainObservation'
import {
  resolveItemDomain as platformResolveItemDomain,
  type ItemDomainResolution,
  type ItemDomainResolutionRules
} from '@platform/ai/analysis-run/run/analysisRuntimePayload'

/**
 * 产品分析条目的域判定规则：合法分析域词表与「没有标签时按来源 id 兜底」的启发式。
 *
 * 判定机制在平台 `run/analysisRuntimePayload`，本包只提供领域词表与来源命名这类领域知识。
 */
export type { ItemDomainResolution }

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
