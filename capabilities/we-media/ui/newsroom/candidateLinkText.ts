/**
 * §9.54 候选详情正文 URL 切分（纯函数，无 React/DOM）：
 * 只认 http:// / https:// 开头的完整 URL；其余文字、标点、空白、换行逐字保留。
 * 尾随英文/中文句读与不配对右括号不入 href；裸域名/非 http(s) 保持纯文本。
 */
export type LinkTextSegment =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'link'; href: string; text: string }>

const TERMINATORS = new Set([
  '。', '，', '、', '；', '：', '！', '？', '）', '】', '》', '」', '』', '〉', '”', '’',
  '<', '>', '"', '`', '|'
])
const TRAILING_ASCII_PUNCT = new Set(['.', ',', ';', ':', '!', '?', "'"])

function isWhitespaceOrTerminator(char: string): boolean {
  return /\s/u.test(char) || TERMINATORS.has(char) || /[\u4e00-\u9fff]/u.test(char)
}

/** 校验并归一成可点 href（仅 http/https 且可被 URL 解析）；否则 undefined。 */
export function httpUrlOf(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  if (!/^https?:\/\//iu.test(value)) return undefined
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    if (parsed.hostname === '') return undefined
    return value
  } catch {
    return undefined
  }
}

function trimUrlTail(token: string): string {
  let end = token.length
  for (;;) {
    if (end <= 0) break
    const last = token[end - 1] ?? ''
    if (TRAILING_ASCII_PUNCT.has(last)) { end -= 1; continue }
    if (last === ')') {
      const before = token.slice(0, end)
      const opens = (before.match(/\(/gu) ?? []).length
      const closes = (before.match(/\)/gu) ?? []).length
      if (closes > opens) { end -= 1; continue }
    }
    break
  }
  return token.slice(0, end)
}

/** 把纯文本切成 文本/链接 片段；未命中 URL 时返回单个 text 段（内容原样），空文本返回空段。 */
export function linkSegmentsOf(text: string): readonly LinkTextSegment[] {
  if (text === '') return Object.freeze([Object.freeze({ kind: 'text' as const, text: '' })])
  const segments: LinkTextSegment[] = []
  let cursor = 0
  const pushText = (value: string): void => {
    if (value !== '') segments.push(Object.freeze({ kind: 'text' as const, text: value }))
  }
  while (cursor < text.length) {
    const rest = text.slice(cursor)
    const match = /https?:\/\//iu.exec(rest)
    if (match === null) { pushText(rest); break }
    const start = cursor + match.index
    const previous = start > 0 ? text[start - 1] ?? '' : ''
    if (/[A-Za-z0-9._-]/u.test(previous)) {
      pushText(text.slice(cursor, start + match[0].length))
      cursor = start + match[0].length
      continue
    }
    let end = start + match[0].length
    while (end < text.length && !isWhitespaceOrTerminator(text[end] ?? '')) end += 1
    const candidate = trimUrlTail(text.slice(start, end))
    const href = httpUrlOf(candidate)
    if (href === undefined) {
      pushText(text.slice(cursor, start + match[0].length))
      cursor = start + match[0].length
      continue
    }
    pushText(text.slice(cursor, start))
    segments.push(Object.freeze({ kind: 'link' as const, href, text: href }))
    cursor = start + href.length
  }
  if (segments.length === 0) return Object.freeze([Object.freeze({ kind: 'text' as const, text } as const)])
  return Object.freeze(segments)
}
