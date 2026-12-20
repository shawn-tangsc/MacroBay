import type { SignificanceSignal } from './significanceChangeMatcher'

/**
 * 分析运行时读「外部塞进来的载荷」的那几个纯函数。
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

export type ItemDomainResolution<TDomain extends string = string> =
  | Readonly<{ ok: true; domain: TDomain }>
  | Readonly<{ ok: false; reasonCode: 'item-domain-unmapped'; dataDomain: string | undefined }>

/**
 * 域判定规则：合法分析域词表与「没有标签时按来源 id 兜底」的启发式。
 * 词表与来源命名都是领域知识，由装配方注入；平台只做判定，不硬编码任何领域的值。
 */
export type ItemDomainResolutionRules<TDomain extends string = string> = Readonly<{
  domains: readonly TDomain[]
  /** 没有标签（或标签不是分析域）时按来源 id 兜底的领域；认不出返回 undefined（不猜）。 */
  fallbackDomainOf?: (sourceId: string) => TDomain | undefined
}>

/**
 * 条目的数据域：认得出就返回，认不出**不猜**。
 *
 * 词表之外的标签不许硬塞进某个域——塞错会产出「看起来对」的错分析。
 * 所以返回**带理由的拒绝**，由调用方说出「这条不按分析处理」——三种结局之外不再有第四种。
 */
export function resolveItemDomain<TDomain extends string>(
  value: unknown,
  sourceId: string,
  rules: ItemDomainResolutionRules<TDomain>
): ItemDomainResolution<TDomain> {
  if (typeof value === 'string' && (rules.domains as readonly string[]).includes(value)) {
    return { ok: true, domain: value as TDomain }
  }
  const fallback = rules.fallbackDomainOf?.(sourceId)
  if (fallback !== undefined) return { ok: true, domain: fallback }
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
