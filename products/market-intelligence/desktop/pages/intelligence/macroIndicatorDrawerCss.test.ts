import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * **样式表里不许有无选择器的孤立声明**（2026-11-26 真缺陷）。
 *
 * `macroIndicatorDrawer.css` 曾有一段 7 行声明丢了选择器、后面还多一个 `}`：浏览器把那段整块丢掉，
 * `.mk-foot-a` 的底样式实际早就失效了。这种损伤**没有任何东西能拦住**——它不是视觉回归（那条规则
 * 本来就不生效）、也不是语法错误（CSS 解析器静默丢弃），构建与用例全绿，只有人眼逐行读才会发现。
 *
 * 判据是**结构**而不是词句：顶层（花括号深度 0）出现的每一段文字，只允许两种——
 * 1. 以 `@` 开头的顶层语句（`@import` / `@charset` 之类），以 `;` 结束；
 * 2. 选择器或 `@media` / `@container` 这类块的前导，以 `{` 结束。
 * 以 `;` 结束又不以 `@` 开头的，就是跑到选择器外面的声明；深度变负则是多了一个 `}`。
 */
const desktopRoot = fileURLToPath(new URL('../../../desktop', import.meta.url))
const drawerStylesRoot = fileURLToPath(new URL('../../../../../capabilities/macro-research/ui/macro-indicator', import.meta.url))

function cssFiles(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name)
    if (entry.isDirectory()) return cssFiles(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

/** 注释按原样换行抹掉（保留行号），引号里的内容跳过——`content: "{"` 不是块。 */
function statements(text: string): readonly Readonly<{ line: number; text: string }>[] {
  const out: { line: number; text: string }[] = []
  let line = 1
  let prelude = ''
  let preludeLine = 1
  let quote: string | undefined
  let depth = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (char === '\n') line += 1
    if (quote !== undefined) {
      if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2)
      const block = text.slice(index, end === -1 ? text.length : end + 2)
      line += (block.match(/\n/g) ?? []).length
      index = end === -1 ? text.length : end + 1
      continue
    }
    if (char === '{') { depth += 1; prelude = ''; preludeLine = line; continue }
    if (char === '}') { depth = Math.max(0, depth - 1); prelude = ''; preludeLine = line; continue }
    if (char === ';') {
      // **只在顶层收**：块内的 `prop: value;` 是正常声明，块外的才是丢了选择器的那一段。
      const statement = prelude.trim()
      if (depth === 0 && statement !== '') out.push({ line: preludeLine, text: statement })
      prelude = ''
      preludeLine = line
      continue
    }
    if (prelude === '' && /\S/.test(char)) preludeLine = line
    prelude += char
  }
  return out
}

/** 深度为负 = 多一个 `}`；结束时不为 0 = 少一个 `}`。两者都会把后面的规则错位。 */
function depthDamage(text: string): readonly string[] {
  let depth = 0
  let quote: string | undefined
  let line = 1
  const damage: string[] = []
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
  for (const char of clean) {
    if (char === '\n') { line += 1; continue }
    if (quote !== undefined) { if (char === quote) quote = undefined; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '{') depth += 1
    // 报一次就把深度夹回 0：一个多余的 `}` 会让后面每个 `}` 都像是多出来的，那会把一处伤报成一片。
    if (char === '}') { depth -= 1; if (depth < 0) { damage.push(`line ${line}: 多出一个 }`); depth = 0 } }
  }
  if (depth !== 0) damage.push(`花括号不平衡（depth=${depth}）`)
  return damage
}

/**
 * **图例多两项之后，标题必须先让位**（界面设计 2026-11-26 量出的真实风险）。
 *
 * 这一行是 `title + 图例 + 工具` 的 flex：图例 5 项共约 660px，左列窄于约 665px 时，
 * `h3` 若没有 `min-width: 0` 就不缩，被挤出容器的是工具按钮（`.mk-minical` 是 `overflow: auto`，
 * 表现是横向滚动条）。判据是结构，不是像素：那条规则必须同时有 min-width / overflow / ellipsis / nowrap。
 */
describe('月历标题行：内容变宽时先截标题', () => {
  it('lets the heading shrink and truncate instead of pushing the tools out', () => {
    const css = readFileSync(
      join(drawerStylesRoot, 'macroIndicatorDrawer.css'), 'utf8')
    const start = css.indexOf('.mk-minical__h h3 {')
    expect(start).toBeGreaterThan(-1)
    const rules = [...css.matchAll(/\.mk-minical__h h3 \{([^}]*)\}/g)].map(match => match[1] ?? '')
    const merged = rules.join(' ')
    for (const declaration of ['min-width: 0', 'overflow: hidden', 'text-overflow: ellipsis', 'white-space: nowrap']) {
      expect(merged, declaration).toContain(declaration)
    }
  })
})

describe('calendar drawer stylesheets', () => {
  it('never leaves a declaration outside a selector (or a stray brace)', () => {
    const problems: string[] = []
    for (const file of [...cssFiles(desktopRoot), ...cssFiles(drawerStylesRoot)]) {
      const text = readFileSync(file, 'utf8')
      const relativePath = relative(process.cwd(), file)
      for (const statement of statements(text)) {
        // 顶层以 `;` 结束的只允许 at-语句（`@import` / `@charset`）；其余都是没有选择器的声明。
        if (!statement.text.startsWith('@')) problems.push(`${relativePath}:${statement.line} 选择器外的孤立声明 ${JSON.stringify(statement.text.slice(0, 60))}`)
      }
      for (const damage of depthDamage(text)) problems.push(`${relativePath}: ${damage}`)
    }
    expect(problems).toEqual([])
  })
})
