/**
 * 通道推送正文的呈现转换：把模型有时写出的 Markdown 排版标记转成纯文本。
 *
 * 只影响**发到通道**的文本（`formatPushText` 一处调用），不改库里的记录、不改站内显示的原文；
 * 只做版式转换，不删正文内容，也不做任何内容判断（不判失败、不截断、不换词）。
 * 手机通道不解析 Markdown，`**`、`##`、表格竖线会原样显示成乱码一样的符号；这里在发送前
 * 把标记去掉。纯文本输入保持原样。
 */

const FENCE = /^\s*(```|~~~)/
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/
const QUOTE = /^\s{0,3}>\s?/
const BULLET = /^(\s*)[-*+]\s+(.*)$/
const HR = /^\s*([-*_])(?:\s*\1){2,}\s*$/
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/
const TABLE_ROW = /^\s*\|.*\|\s*$/

function inlinePlain(line: string): string {
  return line
    // 图片 [alt](url)：只留说明；没有说明时留 url，丢掉语法。
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu, (_match, alt: string, url: string) => alt.trim() || url)
    // 链接 [文字](url)：文字与地址都留，换成可读的「文字 (url)」。
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu, (_match, label: string, url: string) => `${label.trim()} (${url})`)
    // 自动链接 <https://…>。
    .replace(/<(https?:\/\/[^>\s]+)>/gu, '$1')
    // 行内代码 `code`（含双反引号）：只留里面的字。
    .replace(/`+([^`]+?)`+/gu, '$1')
    // 加粗 **x** / __x__。
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/gu, '$2')
    // 斜体 *x*（不碰单个星号，避免把算式里的乘号吃掉）。
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/gu, '$1$2')
    // 删除线 ~~x~~。
    .replace(/~~(?=\S)([\s\S]*?\S)~~/gu, '$1')
    // 反斜杠转义：只去转义符，留下被转义的字符。
    .replace(/\\([\\`*_{}\[\]()#+\-.!>~|])/gu, '$1')
}

/** 把一段模型正文转成适合通道纯文本显示的版本。 */
export function toPlainChannelText(text: string): string {
  const lines = text.split('\n')
  const out: string[] = []
  let inFence = false
  for (const raw of lines) {
    if (FENCE.test(raw)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      out.push(raw)
      continue
    }
    if (HR.test(raw)) continue
    if (TABLE_DIVIDER.test(raw)) continue
    if (TABLE_ROW.test(raw)) {
      const cells = raw.trim().replace(/^\|/u, '').replace(/\|$/u, '').split('|').map(cell => cell.trim()).filter(cell => cell !== '')
      out.push(cells.map(cell => inlinePlain(cell)).join(' / '))
      continue
    }
    const heading = HEADING.exec(raw)
    if (heading !== null) {
      out.push(inlinePlain(heading[1] ?? ''))
      continue
    }
    const quoted = raw.replace(QUOTE, '')
    const bullet = BULLET.exec(quoted)
    if (bullet !== null) {
      out.push(`${bullet[1] ?? ''}· ${inlinePlain(bullet[2] ?? '')}`)
      continue
    }
    out.push(inlinePlain(quoted))
  }
  return out.join('\n')
}
