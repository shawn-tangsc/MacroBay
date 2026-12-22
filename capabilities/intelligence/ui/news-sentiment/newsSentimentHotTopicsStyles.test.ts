import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 热点面板的自造 token 回归守卫（界面设计 2026-12-11 复核）。
 *
 * 这七个名字全仓没有定义：`var()` 拿不到值就回落到继承或声明的兜底，看起来「有点像」，
 * 实际是颜色失去层级、分隔线整条失效、hover 掉进硬编码 rgba（深色主题看不见）。
 * 平台已有的对应物是 `--text-secondary` / `--muted` / `--surface-soft` / `--border` /
 * `--font-meta` / `--font-card-title`，本表只钉住「不再出现这些自造名」。
 */
const UNDEFINED_TOKENS = [
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-fill-quaternary',
  '--color-fill-tertiary',
  '--color-border-secondary',
  '--font-meta-size',
  '--font-body-size'
] as const

const css = readFileSync(new URL('./newsSentiment.css', import.meta.url), 'utf8')

describe('热点面板样式只用已定义的平台 token', () => {
  it('不引用全仓未定义的自造 token', () => {
    expect(UNDEFINED_TOKENS.filter((name) => css.includes(name))).toEqual([])
  })

  it('热点面板段的悬停/展开底色不用硬编码 rgba', () => {
    const hotTopics = css.slice(css.indexOf('.mi-hot-topics'))
    expect(hotTopics.length).toBeGreaterThan(0)
    expect(hotTopics).not.toMatch(/rgba\(/)
  })
})
