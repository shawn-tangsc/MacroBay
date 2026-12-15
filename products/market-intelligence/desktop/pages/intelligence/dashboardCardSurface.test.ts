import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 两块卡去掉填充色（用户 2026-12：「这两块卡片的背景色给我去掉」）。
 *
 * 两张卡（时钟卡 `.mi-clock`、利率数学期望 `.mk-dash-expectation`）的背景改为透明，
 * 让它们落在页面底色上；**描边保留**（用户只说了背景，没说删边框）。
 *
 * 透明之后要盯的是可读性：卡内文字直接压在页面底色（`--bg`）上，两套主题都必须 ≥4.5。
 */
const CLOCK = 'products/market-intelligence/desktop/pages/intelligence/clockCard.css'
const DASHBOARD = 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'
const SHELL = 'apps/desktop-shell/src/renderer/src/styles.css'

const clock = readFileSync(CLOCK, 'utf8')
const dashboard = readFileSync(DASHBOARD, 'utf8')
const shell = readFileSync(SHELL, 'utf8')

const luminance = (hex: string): number => {
  const value = hex.replace('#', '')
  const channel = (offset: number): number => {
    const raw = parseInt(value.slice(offset, offset + 2), 16) / 255
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

const contrast = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

/** 从壳层样式里按主题取一个 token（`:root {` = 深色，`:root[data-theme="light"]` = 浅色）。 */
const tokenOf = (theme: 'dark' | 'light', name: string): string => {
  const lightStart = shell.indexOf(':root[data-theme="light"]')
  const block = theme === 'dark' ? shell.slice(0, lightStart) : shell.slice(lightStart)
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`, 'u').exec(block)
  if (match?.[1] === undefined) throw new Error(`missing --${name} (${theme})`)
  return match[1]
}

describe('the two cards sit on the page background', () => {
  it('fills neither card, and keeps both borders', () => {
    const clockRule = [...clock.matchAll(/^\.mi-clock \{\s*([^}]*)\}/gmu)].at(-1)?.[1] ?? ''
    expect(clockRule, '时钟卡背景该是透明').toContain('background: transparent')
    expect(clockRule, '时钟卡的描边要留着').toMatch(/border: 1px solid var\(--border\)/u)

    // 同一个类名出现两次（外层 flex 一格 + 卡片本体），取**带 border 的那一条**。
    const expectationRule = [...dashboard.matchAll(/\.mk-dash-expectation \{([^}]*)\}/gu)]
      .map((match) => match[1] ?? '').find((body) => body.includes('border:')) ?? ''
    expect(expectationRule, '期望卡背景该是透明').toContain('background: transparent')
    expect(expectationRule, '期望卡的描边要留着').toMatch(/border: 1px solid var\(--border\)/u)
  })

  /** 透明之后文字直接压在页面底色上：两套主题都要过 4.5（深色 16.0/6.5，浅色 14.8/4.6）。 */
  it('keeps the card text readable on the page background in both themes', () => {
    for (const theme of ['dark', 'light'] as const) {
      const background = tokenOf(theme, 'bg')
      for (const name of ['text', 'muted'] as const) {
        const value = contrast(tokenOf(theme, name), background)
        expect(value, `${theme} 主题下 --${name} 对 --bg 只有 ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  /** 名字卡（玻璃牌）与读数都保持不透明底：透明只作用于卡片外壳，不是把所有层都透掉。 */
  it('keeps the opaque bits that carry numbers opaque', () => {
    expect(clock).toMatch(/\.mi-clock__category-name \{[^}]*linear-gradient\(180deg, rgba\(18,48,78/u)
    expect(dashboard).toMatch(/\.mk-dash-expectation__plot|\.mk-plot/u)
  })
})
