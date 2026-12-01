import type { AnalysisChange } from '../analysis/eventGroupService'
import type { SignificanceSignal } from '../analysis/significanceChangeMatcher'

/**
 * 分析运行时读「外部塞进来的载荷」的那几个纯函数。
 *
 * 抽出来的理由只有一个：`registerMarketAnalysisRuntime.ts` 在体积门禁里已经是 671 行的基线文件，
 * 只能变小。这些函数不碰依赖、不藏状态，搬出来行为逐字不变。
 *
 * 共同的姿态是**读不懂就当没有**：载荷是别的模块塞过来的（作业参数），
 * 一个坏字段不该把整次运行或整条分析变成失败。
 */

export function readSignificanceSignals(payload: unknown): readonly SignificanceSignal[] {
  const raw = (payload as { significanceSignals?: unknown } | null)?.significanceSignals
  if (typeof raw !== 'string' || raw.length === 0) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(entry => entry && typeof entry === 'object' && typeof (entry as { eventKey?: unknown }).eventKey === 'string') as SignificanceSignal[] : []
  } catch { return [] }
}

export function readString(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = (value as Record<string, unknown>)[key]
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined
}

export function safeJson(value: string | undefined): Record<string, unknown> {
  if (!value) return {}
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch { return {} }
}

/**
 * 条目的数据域：认得出就返回，认不出**不猜**。
 *
 * 以前这里兜底成 `sentiment`，再靠入口那条「消息面不自动分析」早退丢掉——市场状态、恐惧贪婪、
 * TVL 就这样从 11-18 起连账本都不写一行（#125）。入口早退已经删了，这个兜底也必须一起走。
 *
 * **两张词表不是同一套**：情报侧 `dataDomain` 是 `IntelligenceDataDomain`
 * （macro / crypto-market / asset-market / exchange / project），分析侧要的是 `AnalysisDomain`
 * （macro / capital / sentiment / funding / cross-asset）。中间没有映射的那些（crypto-market 等）
 * 不许硬塞进某个域：塞成 sentiment 就是 11-18 那次静默丢弃，塞成别的域会产出「看起来对」的错分析。
 * 所以返回**带理由的拒绝**，由调用方说出「这条不按分析处理」——三种结局之外不再有第四种（#11）。
 */
export type ItemDomainResolution =
  | Readonly<{ ok: true; domain: AnalysisChange['domain'] }>
  | Readonly<{ ok: false; reasonCode: 'item-domain-unmapped'; dataDomain: string | undefined }>

export function resolveItemDomain(value: unknown, sourceId: string): ItemDomainResolution {
  if (value === 'macro' || value === 'capital' || value === 'sentiment' || value === 'funding' || value === 'cross-asset') {
    return { ok: true, domain: value }
  }
  // 没有标签（或标签不是分析域）时，来源 id 是仅剩的可信事实：资金面与稳定币这两条按它兜。
  if (sourceId.includes('funding')) return { ok: true, domain: 'funding' }
  if (sourceId.includes('stablecoin') || sourceId.includes('router')) return { ok: true, domain: 'capital' }
  return {
    ok: false,
    reasonCode: 'item-domain-unmapped',
    dataDomain: typeof value === 'string' && value.length > 0 ? value : undefined
  }
}

export function readCanonicalAsOf(value: unknown): string | undefined {
  const asOf = readString(value, 'asOf')
  if (!asOf) return undefined
  try { return new Date(asOf).toISOString() === asOf ? asOf : undefined } catch { return undefined }
}
