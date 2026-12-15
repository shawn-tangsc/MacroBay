import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 正文段落不许套「块」样式（用户 2026-12-07 16:3x：截图里正文后面压着一条深色矩形，
 * 滚动时整块跟着走）。
 *
 * 真因是四段正文用了**结论块**那套（深色底 + 左边线 + 内边距）：于是每段后面都画一块，
 * 一行里出现了第二层背景。结论块保留给真正需要它的地方（证据块、数据缺口块…），
 * 正文一律普通段落：无背景、无左边线、无内边距盒子。
 *
 * 两条反向：
 * ① 正文用的那两个类（`__session-narrative` / `__narrative-paragraph`）出现 background 或
 *    border-left → 红；
 * ② 正文渲染器再回去用 `__caveat`（结论块那套）→ 红。
 */
const css = readFileSync(join(__dirname, 'marketAnalysisWorkspace.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const baseCss = readFileSync(join(__dirname, 'intelligence.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function rulesOf(selector: string, source: string): string[] {
  const pattern = new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'gu')
  return [...source.matchAll(pattern)].map(match => match[1] ?? '')
}

describe('正文段落是普通段落', () => {
  it('keeps the narrative paragraphs free of background and left border', () => {
    for (const [selector, source] of [
      ['.mi-analysis-timeline__session-narrative', baseCss],
      ['.mi-analysis-timeline__narrative-paragraph', css]
    ] as const) {
      const rules = rulesOf(selector, source)
      expect(rules.length, `${selector} 应该有样式`).toBeGreaterThan(0)
      for (const rule of rules) {
        expect(rule, `${selector} 不许有背景`).not.toMatch(/background/u)
        expect(rule, `${selector} 不许有左边线`).not.toMatch(/border-left/u)
      }
    }
  })

  it('leaves the conclusion-block style for the blocks that really need it', () => {
    // 结论块那套**不许删**：证据块、数据缺口块还在用。
    // 它和 `__agent-note` 写在同一条选择器里（逗号列表），按整段文本查。
    expect(baseCss).toMatch(/\.mi-analysis-timeline__caveat[^{]*\{[^}]*background/u)
  })
})
