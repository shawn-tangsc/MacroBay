import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 浅色主题下三条图表 series 与两支柱的**合成对比度**必须 ≥ 3:1。
 *
 * 为什么是合成值：费率柱一度是 1.51:1，而它的颜色本身有 2.40:1 —— 差额是 `opacity: .5`
 * 乘出来的。只量颜色会放过它，所以要量「颜色按透明度压在底色上以后」的像素。
 *
 * 为什么读源码而不是量渲染：happy-dom 算不出真实合成色，而 `sampleMode.css` 正是这几个值的
 * owner（深色写在基块、浅色写在 `data-theme='light'` 的重映射块）。
 *
 * 3:1 取自 WCAG 1.4.11（非文本对比度）：图表线条、柱子这类图形对象的下限。
 */
const repoPath = (...parts: readonly string[]): string => resolve(process.cwd(), ...parts)
const sampleModeCss = readFileSync(repoPath('products/market-intelligence/desktop/pages/intelligence/sampleMode.css'), 'utf8')
const positioningCss = readFileSync(repoPath('products/market-intelligence/desktop/features/industry/positioning/PositioningPanel.css'), 'utf8')
const platformStyles = readFileSync(repoPath('apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')

const MINIMUM_CONTRAST = 3

/** 某个块里声明的 `--token: #rrggbb`；块内没声明就返回 undefined。 */
function hexTokenIn(block: string, name: string): string | undefined {
  return new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(block)?.[1].toLowerCase()
}

/** `:root[data-theme='light'] .mi-sample-surface { … }` 整块（按大括号配平，内部的 color-mix 不会截断）。 */
function lightRemapBlock(source: string): string {
  const start = source.indexOf(":root[data-theme='light'] .mi-sample-surface {")
  if (start < 0) throw new Error('浅色重映射块不见了：series token 就没有唯一的浅色取值处')
  let depth = 0
  for (let index = source.indexOf('{', start); index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error('浅色重映射块没有闭合')
}

const lightBlock = lightRemapBlock(sampleModeCss)
const baseBlock = sampleModeCss.slice(0, sampleModeCss.indexOf(':root[data-theme='))

/** 浅色下这个 token 的实际取值：浅色块声明过就用它，否则沿用深色基值（那正是缺陷的成因）。 */
function lightValue(name: string): string {
  const value = hexTokenIn(lightBlock, name) ?? hexTokenIn(baseBlock, name)
  if (value === undefined) throw new Error(`找不到 series token：${name}`)
  return value
}

/** 浅色卡片底色：`styles.css` 的 `:root[data-theme="light"]` 里的 `--surface`。 */
function lightSurface(): string {
  const start = platformStyles.indexOf(':root[data-theme="light"]')
  const block = platformStyles.slice(start, platformStyles.indexOf('}', start))
  const value = hexTokenIn(block, '--surface')
  if (value === undefined) throw new Error('浅色主题没有 --surface，量对比度就没有底色了')
  return value
}

function channels(hex: string): readonly [number, number, number] {
  const value = hex.replace('#', '')
  return [0, 2, 4].map(index => Number.parseInt(value.slice(index, index + 2), 16) / 255) as unknown as readonly [number, number, number]
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastOn(foreground: string, surface: string): number {
  const a = relativeLuminance(channels(foreground))
  const b = relativeLuminance(channels(surface))
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** 把带透明度的颜色压在底色上：这就是读者眼睛看到的那个像素。 */
function composite(foreground: string, surface: string, alpha: number): string {
  const fg = channels(foreground)
  const bg = channels(surface)
  const mix = fg.map((channel, index) => channel * alpha + bg[index]! * (1 - alpha))
  return `#${mix.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`
}

/**
 * 这条柱在浅色下的实际透明度。
 *
 * 两处都要看：组件样式里的基值（深色用），以及 `:root[data-theme='light']` 下的覆盖（浅色用）。
 * 覆盖写在组件样式里而不是 `sampleMode.css`，因为它是这个组件的画法，不是色板。
 */
function barOpacity(series: string): number {
  const opacityOf = (source: string, selector: RegExp): number | undefined => {
    const body = selector.exec(source)?.[1]
    const value = /opacity:\s*([\d.]+)/.exec(body ?? '')?.[1]
    return value === undefined ? undefined : Number(value)
  }
  const lightOverride = opacityOf(positioningCss, new RegExp(
    `:root\\[data-theme=['"]light['"]\\]\\s*\\.mi-positioning-panel__bar\\[data-series=['"]${series}['"]\\][^{]*\\{([^}]*)\\}`
  ))
  const base = opacityOf(positioningCss, new RegExp(
    `(?:^|\\n)\\.mi-positioning-panel__bar\\[data-series=['"]${series}['"]\\][^{]*\\{([^}]*)\\}`
  ))
  const value = lightOverride ?? base
  if (value === undefined) throw new Error(`找不到 ${series} 柱的透明度`)
  return value
}

const surface = lightSurface()

describe('浅色主题的图表 series 对比度', () => {
  it.each([
    ['--mi-dashboard-etf-btc', '持仓卡 BTC 线'],
    ['--mi-dashboard-etf-eth', '持仓卡 ETH 线'],
    ['--mi-dashboard-etf-funds', '资金流卡那条线']
  ] as const)('%s（%s）对浅色底色 ≥ 3:1', (token, label) => {
    const value = lightValue(token)
    const ratio = contrastOn(value, surface)
    // 报出实际值，红的时候一眼能看出差多少。
    expect(ratio, `${label}（${token}）${value} on ${surface} = ${ratio.toFixed(2)}:1`)
      .toBeGreaterThanOrEqual(MINIMUM_CONTRAST)
  })

  it.each([['btc'], ['eth']] as const)('%s 柱按透明度压到底色后仍 ≥ 3:1', (series) => {
    const opacity = barOpacity(series)
    const painted = composite(lightValue(`--mi-dashboard-etf-${series}`), surface, opacity)
    const ratio = contrastOn(painted, surface)
    expect(ratio, `${series} 柱 ${painted}（opacity ${opacity}）on ${surface} = ${ratio.toFixed(2)}:1`)
      .toBeGreaterThanOrEqual(MINIMUM_CONTRAST)
  })
})
