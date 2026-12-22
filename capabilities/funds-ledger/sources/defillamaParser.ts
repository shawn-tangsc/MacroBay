import type { MetricIntelligenceEventDraft } from '@capabilities/data-sources'

type ChainTvlEntry = {
  name?: string
  tvl?: number
}

/**
 * 解析器只读源 id；产品侧传的是完整的 `IntelligenceSourceConfig`，结构上兼容。
 * 这样能力包不必深引 data-sources 的内部 schema（站点底座只经公开入口）。
 */
type DefillamaParseConfig = Readonly<{ sourceId: string }>

export function parseDefillamaTvlPayload(
  payload: unknown,
  config: DefillamaParseConfig
): MetricIntelligenceEventDraft[] {
  const body = payload as ChainTvlEntry[] | { chains?: ChainTvlEntry[]; previousTotal?: number }
  const chains = Array.isArray(body) ? body : (body.chains ?? [])
  const total = chains.reduce((sum, entry) => sum + (entry.tvl ?? 0), 0)
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error('defillama-tvl: missing TVL total')
  }

  const previous = Array.isArray(body) ? undefined : body.previousTotal
  const releaseTime = new Date().toISOString()
  return [
    {
      sourceId: config.sourceId,
      metricKey: 'CHAIN_TVL_TOTAL',
      metricName: 'Chain TVL Total',
      metricKind: 'defi-tvl',
      actual: total,
      previous,
      unit: 'usd',
      period: releaseTime.slice(0, 10),
      releaseTime,
      comparisonBasis: previous !== undefined ? 'actual-vs-previous' : 'level',
      surpriseDirection:
        previous === undefined ? 'unknown' : total > previous ? 'up' : total < previous ? 'down' : 'unknown',
      rawValueJson: JSON.stringify({ chainCount: chains.length })
    }
  ]
}
