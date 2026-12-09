import { stripTemplateTokens } from './newsSentimentFieldScoring'

/**
 * 事实摘取问（用户 2026-12-09）：抽取交本机小模型，判断留给申猴。
 *
 * 从 `newsSentimentFieldScoring.ts` 拆出来的理由不是行数（那个文件贴着 500 行门禁），
 * 是职责：这一份只管「怎么问事实、怎么校验引句」，判定与落库在别处。
 */

/** 事实段最长字数：超了截断而不是判失败（用户 2026-12-09）。 */
export const FIELD_FACTS_MAX_CHARS = 120

/**
 * 第 0 问：**抽取事实**，不判断（用户 2026-12-09）。
 *
 * 只回答发生了什么：谁、做了什么、什么时候、谁说的；后面附一两句原文引句。
 * 「不许解释」这条**不靠句式白名单拦**（团队红线），靠提示词要求 + 抽检；代码只校验两件
 * 可校验的事：输出分成 `facts` / `quotes` 两段，以及每句 quotes 必须是正文里的原样子串。
 */
export const FACTS_SYSTEM = [
  'You extract facts from one crypto-market article. You do NOT judge it.',
  'Answer with exactly two lines:',
  'facts: one Chinese sentence of at most 120 characters — who did what, when, and who reported it.',
  'quotes: 1-2 sentences copied VERBATIM from the article, separated by " | "; do not translate, do not paraphrase.',
  'Never explain, never say whether it is good or bad, and never use words like may/possibly/worth watching/bullish/bearish/advice.'
].join(' ')

/** 引句比对前的归一：折叠空白、弯引号拉直——只抹平排版差异，不抹平措辞。 */
function normalizeQuote(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()
}

/**
 * 事实段解析。
 *
 * **只有形状能判无效**（缺 `facts`/`quotes` 段、引句为空）——这是「没有可发布的东西」，
 * 不是对模型写了什么的判断。引句是否在正文里**不拦**：对不上就标 `verified: false`，
 * 连同事实段一起发布、带注（2026-12-09 团队原则：内容判断不许卡 AI 输出；
 * 对不上就走「再问一次」，仍对不上就带注发布，绝不丢）。
 */
export function parseFactsAnswer(
  text: string,
  body: string
): Readonly<{ text: string; quotes: readonly Readonly<{ text: string; verified: boolean }>[] }> | undefined {
  const clean = stripTemplateTokens(text)
  const factsMatch = /facts?\s*[:：]\s*([\s\S]*?)(?=\n\s*quotes?\s*[:：]|$)/i.exec(clean)
  const quotesMatch = /quotes?\s*[:：]\s*([\s\S]*)$/i.exec(clean)
  if (factsMatch === null || quotesMatch === null) return undefined
  const facts = factsMatch[1]!.replace(/\s+/g, ' ').trim()
  if (facts.length === 0) return undefined
  const quotes = quotesMatch[1]!
    .split(/\s*\|\s*|\n+/)
    .map((entry) => entry.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim())
    .filter((entry) => entry.length > 0)
  if (quotes.length === 0) return undefined
  const haystack = normalizeQuote(body)
  return {
    text: facts.slice(0, FIELD_FACTS_MAX_CHARS),
    quotes: quotes.map((quote) => ({ text: quote, verified: haystack.includes(normalizeQuote(quote)) }))
  }
}
