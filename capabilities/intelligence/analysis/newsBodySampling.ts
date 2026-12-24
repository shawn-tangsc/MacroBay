/**
 * 长文头中尾采样（r57 P1-1，2026-12-25「借 Horizon 方法、不引 Python」）。
 *
 * 现状题面是 `articleText.slice(0, 4000)`：长报道的结论与关键数字常在结尾，会被切掉。
 * 这里改成按段落边界取「开头 40% / 中部 30% / 结尾 30%」并带明确省略标记；
 * 只用于 prompt 构造层，**不改 `news_document.bodyText` 原件、不改存储**。
 */

// 两档预算常量收敛到 schema/newsBodyBudget（唯一出处）；这里再导出，保持既有导入路径不变。
// - NEWS_ANALYSIS_BODY_BUDGET：进模型题面的分析预算（第一问 / 判读 / 交接题面共用；首期沿用 4000）。
// - NEWS_ENRICH_BODY_BUDGET：正文抽取入 `news_document` / 详情回显的上限（保持现状 8000；采样不作用于存储原文）。
import { NEWS_ANALYSIS_BODY_BUDGET } from '../schema/newsBodyBudget'
export { NEWS_ANALYSIS_BODY_BUDGET, NEWS_ENRICH_BODY_BUDGET } from '../schema/newsBodyBudget'

export const NEWS_BODY_SAMPLE_HEAD_RATIO = 0.4
export const NEWS_BODY_SAMPLE_MIDDLE_RATIO = 0.3
const ELLIPSIS = '\n\n……（此处省略若干段）……\n\n'

type Paragraph = Readonly<{ start: number; end: number }>

/** 按换行切出非空段落区间（保留原文偏移；连续空行合并）。 */
function paragraphsOf(text: string): readonly Paragraph[] {
  const out: Paragraph[] = []
  const pattern = /[^\n]+/gu
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    out.push({ start, end })
  }
  return out
}

/** 取 [from, to] 窗口内以段落为单位的片段；若窗口内没有完整段落则硬切。 */
function sliceParagraphs(text: string, paragraphs: readonly Paragraph[], from: number, to: number): string {
  const start = Math.max(0, Math.floor(from))
  const end = Math.min(text.length, Math.ceil(to))
  if (end <= start) return ''
  const inside = paragraphs.filter((p) => p.end > start && p.start < end)
  const complete = inside.filter((p) => p.start >= start && p.end <= end)
  if (complete.length > 0) return text.slice(complete[0]!.start, complete.at(-1)!.end)
  if (inside.length > 0) return text.slice(Math.max(start, inside[0]!.start), Math.min(end, inside.at(-1)!.end))
  return text.slice(start, end)
}

/**
 * 采样正文：`text.length <= budgetChars` 原样返回（字节不变）；超过时取头/中/尾三段并标省略。
 * 段落边界优先，窗口内没有完整段落时才按字符硬切。
 */
export function sampleNewsBody(bodyText: string, budgetChars: number = NEWS_ANALYSIS_BODY_BUDGET): string {
  if (bodyText.length <= budgetChars) return bodyText
  const budget = Math.max(1, Math.floor(budgetChars))
  const paragraphs = paragraphsOf(bodyText)
  const headBudget = Math.max(1, Math.floor(budget * NEWS_BODY_SAMPLE_HEAD_RATIO))
  const middleBudget = Math.max(1, Math.floor(budget * NEWS_BODY_SAMPLE_MIDDLE_RATIO))
  const tailBudget = Math.max(1, budget - headBudget - middleBudget)
  const head = sliceParagraphs(bodyText, paragraphs, 0, headBudget)
  const center = Math.floor(bodyText.length / 2)
  const middle = sliceParagraphs(bodyText, paragraphs, center - middleBudget / 2, center + middleBudget / 2)
  const tail = sliceParagraphs(bodyText, paragraphs, bodyText.length - tailBudget, bodyText.length)
  const parts = [head, middle, tail].filter((part) => part.length > 0)
  return parts.join(ELLIPSIS)
}

/** 只取开头（不采样）的旧行为，留给不需要头中尾的调用方对照/回滚。 */
export function sliceNewsBodyHead(bodyText: string, budgetChars: number = NEWS_ANALYSIS_BODY_BUDGET): string {
  return bodyText.slice(0, budgetChars)
}
