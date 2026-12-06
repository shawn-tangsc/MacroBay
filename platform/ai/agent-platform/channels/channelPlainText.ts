/**
 * 频道出站正文的**纯文本化**：手机端不渲染 markdown，读者看到的是一堆符号（用户 2026-12-06 报）。
 *
 * 为什么放在投递层：模型自己「记得别写 md」是软约束，下一条就可能忘；这里是一道**硬出口**，
 * 本地 agent 的回复与旁路 bot 的回复都从这里出去，一处生效。
 *
 * 转换只做「去掉标记、保留字」，绝不重排内容：
 * - 强调（`**` / `__` / `*` / `_` / `~~`）去标记留字；`2*3` 这种算术里的 `*` 不动；
 * - 标题去掉行首 `#`；引用去掉行首 `>`；无序列表换成「· 」；有序列表原样；
 * - 代码围栏去掉围栏与语言标记，**内容原样保留**（围栏里的 `*` 不当强调）；
 * - 行内代码去反引号；链接变「文字（url）」；
 * - 表格每行去 `|`、单元格用「 · 」连，分隔行整行删掉；
 * - 连续 3 行以上空行压成 1 行，行尾空格去掉。
 *
 * 幂等：纯文本再过一次不变（投递路径可能经过两次，不能越转越短）。
 */
export function toChannelPlainText(input: string): string {
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let inFence = false
  let fenceIndent = ''

  for (const rawLine of lines) {
    const line = rawLine.replace(/[ \t]+$/u, '')
    const fence = /^(\s*)```/u.exec(line)
    if (fence !== null) {
      if (!inFence) {
        inFence = true
        fenceIndent = fence[1] ?? ''
        continue
      }
      inFence = false
      fenceIndent = ''
      continue
    }
    if (inFence) {
      // 围栏内一字不改：那是代码，不是排版。
      out.push(line)
      continue
    }
    void fenceIndent
    // 表格分隔行（|---|:--:|）整行删掉。
    if (/^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/u.test(line) && line.includes('-') && (line.includes('|') || line.includes(':'))) {
      continue
    }
    // 表格行：去掉首尾竖线，单元格用「 · 」连。
    if (line.includes('|') && line.trim().startsWith('|')) {
      const cells = line.trim().replace(/^\|/u, '').replace(/\|$/u, '').split('|').map((cell) => cell.trim()).filter((cell) => cell.length > 0)
      if (cells.length > 0) {
        out.push(cells.map((cell) => inlineToPlain(cell)).join(' · '))
        continue
      }
    }
    if (/^\s*#{1,6}\s+/u.test(line)) {
      out.push(inlineToPlain(line.replace(/^\s*#{1,6}\s+/u, '').trim()))
      continue
    }
    if (/^\s*>\s?/u.test(line)) {
      out.push(inlineToPlain(line.replace(/^\s*>\s?/u, '')))
      continue
    }
    const unordered = /^(\s*)[-*+]\s+(.*)$/u.exec(line)
    if (unordered !== null) {
      out.push(`${unordered[1] ?? ''}· ${inlineToPlain(unordered[2] ?? '')}`)
      continue
    }
    out.push(inlineToPlain(line))
  }

  // 连续 3 行以上空行压成 1 行；行尾空白已经在上一步去掉。
  const collapsed: string[] = []
  let blankRun = 0
  for (const line of out) {
    if (line.trim().length === 0) {
      blankRun += 1
      if (blankRun > 1) continue
      collapsed.push('')
      continue
    }
    blankRun = 0
    collapsed.push(line)
  }
  return collapsed.join('\n').replace(/^\n+|\n+$/gu, '')
}

/** 行内标记：链接 → 文字（url）、行内代码去反引号、强调去标记留字（算术不误伤）。 */
function inlineToPlain(text: string): string {
  let result = text
  const links: string[] = []
  // 先把链接摘出来（里面有括号，后面正则容易误伤）。
  result = result.replace(/\[([^\]\n]+)\]\((\S+?)\)/gu, (_match, label: string, url: string) => {
    links.push(`${label}（${url}）`)
    return `\u0000${links.length - 1}\u0000`
  })
  result = result.replace(/`([^`\n]+)`/gu, '$1')
  result = stripEmphasis(result)
  result = result.replace(/\u0000(\d+)\u0000/gu, (_match, index: string) => links[Number(index)] ?? '')
  return result
}

function stripEmphasis(text: string): string {
  let result = text
  // 成对的三类：两个字符的标记（`**` `__` `~~`）先处理，避免被单字符规则拆坏。
  result = result.replace(/(?<![*\w])\*\*([^*\n]+?)\*\*(?![*\w])/gu, '$1')
  result = result.replace(/(?<![_\w])__([^_\n]+?)__(?![_\w])/gu, '$1')
  result = result.replace(/~~([^~\n]+?)~~/gu, '$1')
  // 斜体：两侧不能是字母数字或同一个标记（`2*3`、`a_b` 不动）。
  result = result.replace(/(?<![*·\w])\*([^*\s][^*\n]*?)\*(?![*\w])/gu, '$1')
  result = result.replace(/(?<![_·\w])_([^_\s][^_\n]*?)_(?![_\w])/gu, '$1')
  return result
}