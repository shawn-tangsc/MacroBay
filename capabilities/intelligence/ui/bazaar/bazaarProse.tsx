import { Fragment, type ReactElement } from 'react'

export type BazaarProseToken =
  | Readonly<{ type: 'text'; value: string }>
  | Readonly<{ type: 'break' }>
  | Readonly<{ type: 'link'; label: string; href: string }>

export type BazaarProseParagraph = readonly BazaarProseToken[]

const LINK_PATTERN = /\[([^\]\n]+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/g

function pushText(tokens: BazaarProseToken[], value: string): void {
  const parts = value.split('\n')
  for (let index = 0; index < parts.length; index += 1) {
    if (index > 0) tokens.push({ type: 'break' })
    const part = parts[index]
    if (part !== undefined && part !== '') tokens.push({ type: 'text', value: part })
  }
}

/**
 * 解读正文的行内格式化（纯函数）：认 `[文字](目标)`；只有 http/https 成链，
 * 其他目标只显示文字；不显示 URL/方括号，不解析 HTML。段落按空行分，单换行成 break。
 */
export function parseBazaarProse(text: string): readonly BazaarProseParagraph[] {
  const src = String(text ?? '')
  return src.split(/\n{2,}/).map((paragraph) => {
    const tokens: BazaarProseToken[] = []
    const pattern = new RegExp(LINK_PATTERN.source, 'g')
    let last = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(paragraph)) !== null) {
      pushText(tokens, paragraph.slice(last, match.index))
      const label = match[1] ?? ''
      const target = (match[2] ?? '').trim()
      if (/^https?:\/\//iu.test(target)) {
        tokens.push({ type: 'link', label, href: target })
      } else {
        pushText(tokens, label)
      }
      last = pattern.lastIndex
    }
    pushText(tokens, paragraph.slice(last))
    return tokens
  })
}

/** 渲染解读正文：React 文本节点天然转义，链接只生成受控的 `<a>`。 */
export function BazaarProse(props: Readonly<{ text: string }>): ReactElement {
  const paragraphs = parseBazaarProse(props.text)
  return (
    <div className="prose">
      {paragraphs.map((tokens, paragraphIndex) => (
        <p key={paragraphIndex}>
          {tokens.map((token, tokenIndex) => {
            if (token.type === 'text') {
              return <Fragment key={tokenIndex}>{token.value}</Fragment>
            }
            if (token.type === 'break') {
              return <br key={tokenIndex} />
            }
            return (
              <a
                className="inline-link"
                href={token.href}
                target="_blank"
                rel="noreferrer"
                key={tokenIndex}
              >
                {token.label}
              </a>
            )
          })}
        </p>
      ))}
    </div>
  )
}
