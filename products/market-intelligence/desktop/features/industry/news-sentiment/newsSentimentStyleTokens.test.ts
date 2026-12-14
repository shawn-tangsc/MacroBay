import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 舆情样式与殿详情/发稿单详情**同一套写法**（用户 2026-12-14「相同的展示方式要统一」）。
 *
 * 两条判据，各自能红：
 *
 * 1. **字号只用平台档位**：`font-size: <数>px` 归零。自有档位之外的 9 / 9.5 / 10 / 10.5 / 12.5
 *    都已归到 `--font-meta` / `--font-body`（见提交说明里那张「改前 → 改后 → 属哪一档」表）。
 * 2. **颜色只用 token，不写兜底**：`var(--全局token, #hex)` 归零——兜底色是同一颜色的第二份拷贝，
 *    改 token 时它不动。**例外**：`--mi-conclusion-*` 是产品局部 token（只在
 *    `.mi-analysis-dashboard-layout` 里定义、没有浅色档），抽屉 portal 出去后取不到，
 *    那几处兜底就是它的缺省值，不是拷贝——所以只放行这两个名字。
 */
const css = readFileSync(new URL('./newsSentiment.css', import.meta.url), 'utf8')

/** 产品局部 token：允许保留自己的兜底（作用域外取不到值）。 */
const ALLOWED_LOCAL = new Set(['--mi-conclusion-positive', '--mi-conclusion-negative'])

function codeOnly(source: string): string {
  // 注释里的数字与 hex 不算（说明文字里常有「340–360 宽」「#hex 举例」这类）。
  return source.replace(/\/\*[\s\S]*?\*\//gu, '')
}

describe('舆情样式：字号与颜色都只走一处', () => {
  it('不存在 `font-size: <数>px` 的字面量', () => {
    const literals = codeOnly(css)
      .split('\n')
      .map((line, index) => ({ line: index + 1, text: line }))
      .filter((entry) => /font-size:\s*[\d.]+px/u.test(entry.text))
      .map((entry) => `${entry.line}: ${entry.text.trim()}`)
    expect(literals).toEqual([])
  })

  it('全局 token 的 `var(--x, #hex)` 兜底归零；产品局部 token 的兜底保留', () => {
    // 先**收集**再筛，不许先替换后搜——那样永远搜不到自己的目标（假绿）。
    const offenders = [...codeOnly(css).matchAll(/var\((--[a-z-]+),\s*#[0-9a-fA-F]{3,8}\)/gu)]
      .map((match) => match[1] as string)
      .filter((name) => !ALLOWED_LOCAL.has(name))
    expect(offenders).toEqual([])
  })

  it('产品局部 token 的兜底仍然在（它取不到值时必须还有颜色，不许删成裸 var）', () => {
    // 反向：谁把这两处兜底当「重复」删掉，抽屉里的涨跌色会静默变继承色。
    expect(css).toContain('var(--mi-conclusion-positive, #55d69b)')
    expect(css).toContain('var(--mi-conclusion-negative, #ff8a9b)')
  })
})
