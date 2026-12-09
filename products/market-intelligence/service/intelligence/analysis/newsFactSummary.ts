/**
 * 本机小模型抽出的「事实段」在解读链路上的用法（用户 2026-12-09 定分工）。
 *
 * 分工：**小模型只抽取事实**（谁、做了什么、什么时候、来源），**申猴只做判断**。
 * 解读这一侧因此要做三件事：
 * 1. 事实段 + 引句优先用于段 2「发生了什么」，申猴的任务消息只带「事实段 + 引句 + 前 600 字」，
 *    不再塞全文；
 * 2. 引句必须能在正文里**原样找到**（子串校验）——对不上就不用，宁可回退原文；
 * 3. 抽取失败/缺失 → 回退读原文，并落一行日志说明「本次回退原文」，不拿半截摘要做判断。
 *
 * 这一层不判断事实对不对（那是抽取侧的活），只做形状与「引句能否核对」这两件可代码校验的事。
 */
export type NewsFactSummaryInput = Readonly<{
  /** 小模型写的事实段（纯事实，不含判断词）。 */
  facts: string
  /** 原文引句：必须是正文里的原样子串。 */
  quotes: readonly string[]
}>

export type NewsFactSummary = Readonly<{
  facts: string
  quotes: readonly string[]
}>

export const newsFactSummaryPolicy = Object.freeze({
  /** 事实段上屏上限（抽取侧目标 ≤120 字；超了截断，不判失败）。 */
  maximumFactsCharacters: 120,
  /**
   * 任务消息里附带的原文上下文上限：600 字。
   *
   * 为什么不是全文：抽取已经把「发生了什么」压成事实段，再附全文就把申猴的输入打回十几 KB，
   * 这次分工就白做了。前 600 字足够申猴核对语气与主体。
   */
  contextCharacters: 600
})

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 把抽取结果整理成可用于提示词/校验的形状；不可用就返回 `undefined`（调用方回退原文）。
 *
 * 规则：事实段为空 → 不可用；引句逐条按「是不是正文原样子串」过滤，**一条都不剩**也算不可用
 * （没有可核对的原文，就不许用它替代正文）；事实段超长只截断，不判失败。
 */
export function usableNewsFactSummary(
  input: NewsFactSummaryInput | undefined,
  bodyText: string
): NewsFactSummary | undefined {
  if (input === undefined) return undefined
  const facts = trimmed(input.facts)
  if (facts.length === 0) return undefined
  const body = bodyText
  const quotes = input.quotes.map(quote => trimmed(quote)).filter(quote => quote.length > 0 && body.includes(quote))
  if (quotes.length === 0) return undefined
  const clamped = facts.length > newsFactSummaryPolicy.maximumFactsCharacters
    ? `${facts.slice(0, newsFactSummaryPolicy.maximumFactsCharacters - 1)}…`
    : facts
  return Object.freeze({ facts: clamped, quotes: Object.freeze(quotes) })
}

/** 任务消息里附带的原文上下文：只取前 N 字（不足就全给）。 */
export function newsFactSummaryContext(bodyText: string | undefined): string {
  const text = (bodyText ?? '').trim()
  if (text.length === 0) return ''
  return text.length > newsFactSummaryPolicy.contextCharacters
    ? `${text.slice(0, newsFactSummaryPolicy.contextCharacters)}…（后略）`
    : text
}

/** 回退日志：抽取不可用时，读原文这件事必须留痕（不静默切换）。 */
export function logNewsFactSummaryFallback(itemId: string | undefined, reason: 'absent' | 'unusable'): void {
  console.log(JSON.stringify({ marker: 'MI_NEWS_FACT_SUMMARY_FALLBACK', itemId: itemId ?? null, reason }))
}
