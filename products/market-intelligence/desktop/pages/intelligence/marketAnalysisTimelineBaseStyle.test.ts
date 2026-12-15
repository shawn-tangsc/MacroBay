import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 时间轴基础那一条（用户 2026-12-07 16:5x 在 DevTools 里逐条取消验证）：
 * **只去掉 `min-height: 100%`**，页面就正常了——内层强行撑满会和滚动容器打架。
 *
 * 反向两条：
 * ① `min-height: 100%` 又出现 → 红；
 * ② 这条规则里再出现 `overflow` / `flex`（上一轮被否过两次的容器链改动）→ 红。
 */
const css = readFileSync(join(__dirname, 'intelligence.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function baseRule(): string {
  const match = /(?:^|\n)\s*\.mi-analysis-timeline\s*\{([^}]*)\}/u.exec(css)
  expect(match, '.mi-analysis-timeline 应该有基础规则').not.toBeNull()
  return match![1]!
}

describe('时间轴基础样式', () => {
  it('does not force the inner layer to full height any more', () => {
    expect(baseRule()).not.toMatch(/min-height:\s*100%/u)
  })

  it('keeps the look and leaves the container chain alone', () => {
    const rule = baseRule()
    expect(rule).toContain('padding: 26px 32px')
    expect(rule).toContain('background: var(--bg)')
    expect(rule).toContain('color: var(--text)')
    // 上一轮把 overflow / flex 改来改去、被否过两次：这条基础规则里不许再出现它们。
    expect(rule).not.toMatch(/overflow/u)
    expect(rule).not.toMatch(/\bflex/u)
  })
})
