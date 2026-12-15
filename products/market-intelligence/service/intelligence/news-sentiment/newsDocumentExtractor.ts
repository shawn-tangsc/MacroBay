import { NEWS_SENTIMENT_LIMITS } from '../schema/newsSentiment'

/**
 * 正文**够不够用**的下限（2026-12-09 从 200 降到 80）。
 *
 * 这是**抓取判据，不是质量判据**：100–200 字的短简报是正常新闻（实测全库 1080 条被判太短，
 * 其中 985 条是 100–200 字），旧值把它们当成「没有正文」，于是解读只能写「仅据标题」。
 *
 * 状态与可用性**分开**（用户 2026-12-09：不许让「有正文」和「没正文」共用一个状态）：
 * - `available`（≥80 字）：正常正文；
 * - `too-short`（有正文但偏短）：**正文存在**，`body_text` 照常传给下游，是否可用由
 *   `NEWS_BODY_USABLE_MIN_CHARS` 判——`too-short` 不等于「没有正文」；
 * - `failed`：抓取失败（真没有），带具名原因码。
 */
export const NEWS_BODY_MIN_CHARS = 80

/** 偏短正文的**可用下限**：50 字以下当没有（一两个词不构成可解读的正文）。 */
export const NEWS_BODY_USABLE_MIN_CHARS = 50

/** 一条已落库的正文能不能拿去解读：抓取没失败、正文够长、且真的有字。 */
export function isNewsBodyUsable(document: { state: string; bodyText?: string; bodyChars?: number } | undefined): boolean {
  if (document === undefined || document.state === 'failed') return false
  if (!document.bodyText) return false
  // `available` 就是抽取成功：不再用字数二次判它（老记录可能没写 bodyChars）。
  if (document.state === 'available') return true
  const chars = document.bodyChars ?? document.bodyText.length
  return chars >= NEWS_BODY_USABLE_MIN_CHARS
}

export type ExtractedNewsBody = {
  text: string
  chars: number
  state: 'available' | 'too-short'
}

type ContainerRule =
  | { kind: 'div-class'; token: string }
  | { kind: 'div-id'; id: string }
  | { kind: 'tag'; tag: string }

/**
 * 每源的主内容容器。选择器来自真实页面（设计 154 §6.1）：
 * - SEC: `field--name-body`（`.gov` 横幅与页脚都在容器外）
 * - CoinDesk: `document-body`（导航与 byline 在容器外）
 * - OKX: `<article>`
 * - Fed: `#article`（2026-11-25 的新闻稿页：`<div id="article">` 之外还有 "Stay Connected" 那排社交链接、
 *   "Recent Postings" 侧栏；不用容器会把整段站点壳子当成正文）
 * 选择器失效时回退「全页 p/li 过滤」，并靠抽取版本记录口径。CFTC 的新闻稿页没有稳定容器，
 * 走的就是回退路径（实测首段即 "WASHINGTON — …"，可读）。
 */
const CONTAINERS: Readonly<Record<string, ContainerRule>> = {
  'sec-rss': { kind: 'div-class', token: 'field--name-body' },
  'coindesk-rss': { kind: 'div-class', token: 'document-body' },
  'okx-latest-announcements': { kind: 'tag', tag: 'article' },
  'federal-reserve-rss': { kind: 'div-id', id: 'article' }
}

const CHROME_RE =
  /^(official websites use \.gov|secure \.gov websites|share this article|copy link|make preferred|\d+ min read|advertisement|subscribe|sign up|related|latest crypto news|skip to main content|disclosure\s*&|coindesk is an award-winning|bullish owns and invests|may receive bullish equity-based compensation|editorial policies|this article is for informational purposes|follow us on)/i

/** 纯函数：HTML → 正文文本。不依赖 DOM，不引第三方正文库。 */
export function extractNewsBody(input: { sourceId: string; html: string; maxChars?: number }): ExtractedNewsBody {
  const maxChars = input.maxChars ?? NEWS_SENTIMENT_LIMITS.bodyChars
  const container = selectContainer(input.html, CONTAINERS[input.sourceId])
  const primary = paragraphsToText(container ?? input.html, maxChars)
  // Some CoinDesk responses render the story outside `document-body` and use divs instead of
  // paragraphs. Fall back to the readable main region rather than storing a zero-length body.
  const text = primary.length >= NEWS_BODY_MIN_CHARS ? primary : readableFallback(input.html, maxChars)
  return {
    text,
    chars: text.length,
    state: text.length >= NEWS_BODY_MIN_CHARS ? 'available' : 'too-short'
  }
}

function selectContainer(html: string, rule: ContainerRule | undefined): string | undefined {
  if (!rule) return undefined
  if (rule.kind === 'tag') return extractTag(html, rule.tag)
  if (rule.kind === 'div-id') return extractDivsById(html, rule.id)
  return extractDivsByClass(html, rule.token)
}

/** Same balanced-block scan as the class rule, matched on `id` instead. */
function extractDivsById(html: string, id: string): string | undefined {
  const openerRe = new RegExp(`<div[^>]*\\bid="${escapeRegExp(id)}"[^>]*>`, 'gi')
  const opener = openerRe.exec(html)
  if (!opener) return undefined
  const start = opener.index + opener[0].length
  let depth = 1
  const tagRe = /<\/?div\b[^>]*>/gi
  tagRe.lastIndex = start
  let match: RegExpExecArray | null
  let end = html.length
  while ((match = tagRe.exec(html))) {
    depth += match[0].startsWith('</') ? -1 : 1
    if (depth === 0) { end = match.index; break }
  }
  return html.slice(start, end)
}

/**
 * CoinDesk splits one article across several sibling `document-body` blocks (a summary block plus
 * the sections between embeds), so taking the first match returns only a teaser. Collect every
 * balanced block instead; nested matches are skipped because the outer slice already covers them.
 */
function extractDivsByClass(html: string, token: string): string | undefined {
  const openerRe = new RegExp(`<div[^>]*class="[^"]*${escapeRegExp(token)}[^"]*"[^>]*>`, 'gi')
  const chunks: string[] = []
  let coveredUntil = 0
  let opener: RegExpExecArray | null
  while ((opener = openerRe.exec(html))) {
    if (opener.index < coveredUntil) continue
    const start = opener.index + opener[0].length
    let depth = 1
    const tagRe = /<\/?div\b[^>]*>/gi
    tagRe.lastIndex = start
    let match: RegExpExecArray | null
    let end = html.length
    while ((match = tagRe.exec(html))) {
      depth += match[0].startsWith('</') ? -1 : 1
      if (depth === 0) { end = match.index; break }
    }
    chunks.push(html.slice(start, end))
    coveredUntil = end
  }
  return chunks.length > 0 ? chunks.join('\n') : undefined
}

function extractTag(html: string, tag: string): string | undefined {
  const open = new RegExp(`<${tag}\\b[^>]*>`, 'i').exec(html)
  if (!open) return undefined
  const start = open.index + open[0].length
  const close = html.toLowerCase().indexOf(`</${tag}>`, start)
  return close > start ? html.slice(start, close) : html.slice(start)
}


/** Last-resort readable text: main/article content with block boundaries, disclosure removed. */
function readableFallback(html: string, maxChars: number): string {
  const region = extractTag(html, 'main') ?? extractTag(html, 'article') ?? html
  const cleaned = region
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form|svg|noscript|iframe)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|section|blockquote|h[1-6]|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
  const blocks = decodeEntities(cleaned.replace(/<[^>]+>/g, ' '))
    .split('\n')
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter((block) => block.length >= 30 && !CHROME_RE.test(block))
  const joined = blocks.join('\n\n')
  return joined.length <= maxChars ? joined : joined.slice(0, maxChars)
}
function paragraphsToText(html: string, maxChars: number): string {
  const cleaned = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form|svg|noscript|iframe)\b[\s\S]*?<\/\1>/gi, ' ')

  const blocks: string[] = []
  const blockRe = /<(p|li|h2|h3)\b[^>]*>([\s\S]*?)<\/\1>/gi
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(cleaned))) {
    const text = toPlainText(match[2])
    if (!text || text.length < 15) continue
    if (CHROME_RE.test(text)) continue
    if (blocks[blocks.length - 1] === text) continue
    blocks.push(text)
  }

  const joined = blocks.join('\n\n')
  if (joined.length <= maxChars) return joined
  const slice = joined.slice(0, maxChars)
  const lastSpace = slice.lastIndexOf(' ')
  return lastSpace > maxChars * 0.8 ? slice.slice(0, lastSpace) : slice
}

function toPlainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&[lr]squo;/gi, '’')
    .replace(/&[lr]dquo;/gi, '“')
}

function safeCodePoint(code: number): string {
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
