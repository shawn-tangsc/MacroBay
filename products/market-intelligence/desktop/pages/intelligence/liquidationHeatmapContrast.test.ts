import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 清算热力图三级配色的对比度守卫（2026-12-09，架构师口径）。
 *
 * 两条硬要求：
 * 1. **单调递增**：l1 < l2 < l3。只要求「都过线」不够——调换位置后也能都过线，但「越深越重」
 *    就读反了，读者会把最轻的一档当成最严重的；
 * 2. **底色按 `--mi-dashboard-surface`（#15191d）算**，不是页面更黑的那层。
 *
 * 深色三级直接量；浅色三级量它压在同色系浅底上的对比度。
 */
const css = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/intelligence.css'),
  'utf8'
)

function token(name: string, block: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block)
  expect(match, `色板里没有 --${name}`).not.toBeNull()
  return match![1]!
}

function luminance(hex: string): number {
  const value = hex.replace('#', '')
  const channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255)
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground)
  const b = luminance(background)
  const [light, dark] = a > b ? [a, b] : [b, a]
  return (light + 0.05) / (dark + 0.05)
}

/** 深色块 = 第一段 `:root`/`.mi-intelligence-surface` 里那组；浅色块 = 后面 `[data-theme='light']` 那段。 */
const darkBlock = css.slice(0, css.indexOf("data-theme='light'"))
const lightBlock = css.slice(css.indexOf("data-theme='light'"))

describe('清算热力图三级配色', () => {
  it('深色：三级对 --mi-dashboard-surface 单调递增，且每一级都看得见', () => {
    const surface = token('mi-dashboard-surface', darkBlock)
    const levels = [1, 2, 3].map((level) => token(`mi-dashboard-liquidation-${level}`, darkBlock))
    const ratios = levels.map((hex) => contrast(hex, surface))
    expect(ratios[0]!, '最浅那档几乎和底色一样').toBeGreaterThan(1.15)
    expect(ratios[0]!, '三级不是单调递增：读者会把轻的当重的').toBeLessThan(ratios[1]!)
    expect(ratios[1]!).toBeLessThan(ratios[2]!)
  })

  it('浅色：同样单调递增（色值在浅色块里单独给一套）', () => {
    const surface = token('mi-dashboard-surface', darkBlock) // 浅色下 surface 走 var(--surface)
    const levels = [1, 2, 3].map((level) => token(`mi-dashboard-liquidation-${level}`, lightBlock))
    // 浅色底用一个亮底来量：三级都在浅底上要越深越明显。
    const lightSurface = '#ffffff'
    const ratios = levels.map((hex) => contrast(hex, lightSurface))
    expect(ratios[0]).toBeLessThan(ratios[1]!)
    expect(ratios[1]).toBeLessThan(ratios[2]!)
    // surface 这个 token 在浅色块里是 var(--surface)，这里只确认它存在。
    expect(surface.length).toBe(7)
  })
})
