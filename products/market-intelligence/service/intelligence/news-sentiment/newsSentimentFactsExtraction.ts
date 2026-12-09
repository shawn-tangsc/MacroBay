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
  'Every name of a person, organization, institution or outlet must be copied EXACTLY as the article writes it — do not translate it, do not transliterate it, do not shorten it, do not swap one outlet for another.',
  'If the article does not name who did it or who reported it, leave that part out; never fill the gap with a name of your own.',
  'quotes: 1-2 sentences copied VERBATIM from the article, separated by " | "; do not translate, do not paraphrase.',
  'Never explain, never say whether it is good or bad, and never use words like may/possibly/worth watching/bullish/bearish/advice.'
].join(' ')

/** 引句比对前的归一：折叠空白、弯引号拉直——只抹平排版差异，不抹平措辞。 */
function normalizeQuote(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()
}

/**
 * 事实段超长时截断：**切在分句边界，不切在第 N 个字上**。
 *
 * 2026-12-09 真库：210 条事实段里 8 条正好 120 字、17 条断在英文单词中间
 * （「…as BTC rebou」）。按字数硬切会切出半个词、半句话，读者没法引用，也没法核对。
 * 优先切在句末标点，其次分句标点，再次空格；三处都没有才退回硬切（不因此丢内容判断）。
 */
export function cutAtBoundary(text: string, maxChars: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed
  const head = trimmed.slice(0, maxChars)
  const floor = Math.floor(maxChars / 2)
  const sentence = Math.max(
    head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'),
    head.lastIndexOf('!'), head.lastIndexOf('?')
  )
  if (sentence >= floor) return head.slice(0, sentence + 1).trim()
  const clause = Math.max(
    head.lastIndexOf('；'), head.lastIndexOf(';'), head.lastIndexOf('，'), head.lastIndexOf(','), head.lastIndexOf('、')
  )
  if (clause >= floor) return head.slice(0, clause).trim()
  const space = head.lastIndexOf(' ')
  return space >= floor ? head.slice(0, space).trim() : head
}

/** 事实句里会被当「名字」核一遍的东西：拉丁专名、连字符 slug、中文机构/人物/媒体名。 */
const LATIN_NAME = /\b[A-Z][A-Za-z0-9&.'’-]*(?:\s+[A-Z][A-Za-z0-9&.'’-]*)*/g
const KEBAB_SLUG = /\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g
const CN_ORG = /[\u4e00-\u9fff]{2,10}(?:大学|学院|公司|集团|研究院|研究所|实验室|委员会|监管局|交易所|银行|基金会|协会|通讯社|新闻|研究人员|分析师|记者)/g
const CN_OUTLET = /(?:据|援引)([\u4e00-\u9fffA-Za-z·]{2,10})(?:报道|称|消息|援引)/g

/** 句首/连接词不是名字：只挡这些通用词，不列任何媒体或机构名（那会变成词表）。 */
const NAME_STOPWORDS = new Set([
  'The', 'This', 'That', 'These', 'Those', 'According', 'Yesterday', 'Today', 'Meanwhile',
  'However', 'Sources', 'Data', 'Bitcoin', 'Ethereum', 'Crypto'
])

/**
 * 事实句里**在正文中找不到原词**的名字（2026-12-09 修「来源写错」）。
 *
 * 这是一个**可核对的事实**，不是对写法的判断：名字要么是正文里的原串，要么不是。
 * 找不到的名字可能是译名（「英国央行」对原文 Bank of England），也可能是编出来的
 * （真例：正文写 Google Quantum AI ＋ KTH，事实句写「中国研究人员」；正文 Fortune，事实句写「福布斯」）。
 * 两种情况读者都该知道「这句的主体不在原文里」，所以**只记录、不拦输出**——
 * 内容判断不许卡 AI 输出（2026-12-09 团队原则）；事实句照写、照发，附这条注。
 */
export function unverifiedFactNames(factText: string, body: string): readonly string[] {
  const haystack = body.toLowerCase().replace(/[\u2018\u2019]/g, "'")
  const found = new Set<string>()
  for (const match of factText.matchAll(LATIN_NAME)) {
    const name = match[0].replace(/[.'’-]+$/, '')
    if (name.length < 4 || NAME_STOPWORDS.has(name)) continue
    if (!haystack.includes(name.toLowerCase().replace(/[\u2018\u2019]/g, "'"))) found.add(name)
  }
  for (const match of factText.matchAll(KEBAB_SLUG)) {
    const name = match[0]
    if (name.length < 6 || haystack.includes(name)) continue
    found.add(name)
  }
  for (const match of factText.matchAll(CN_ORG)) {
    const name = match[0]
    // 少于 5 个字的机构名（「商务部」「央行」）多半是正常译名，不逐条报；5 字以上才是可核的具体主体。
    if (name.length < 5) continue
    if (!body.includes(name)) found.add(name)
  }
  for (const match of factText.matchAll(CN_OUTLET)) {
    const name = match[1]
    if (name === undefined || body.includes(name)) continue
    found.add(name)
  }
  return [...found].slice(0, 8)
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
): Readonly<{
  text: string
  quotes: readonly Readonly<{ text: string; verified: boolean }>[]
  namesUnverified: readonly string[]
}> | undefined {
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
    // 超长按分句边界切：切出半个词、半句话的事实段没法引用，也没法核对（2026-12-09）。
    text: cutAtBoundary(facts, FIELD_FACTS_MAX_CHARS),
    // 名字核对在**切之前**做：切掉的那半句里如果有名字，也要记下来。
    namesUnverified: unverifiedFactNames(facts, body),
    quotes: quotes.map((quote) => ({ text: quote, verified: haystack.includes(normalizeQuote(quote)) }))
  }
}
