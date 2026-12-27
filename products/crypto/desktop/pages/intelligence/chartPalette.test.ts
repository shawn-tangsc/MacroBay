import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 图表序列色板唯一 owner（`--mi-dashboard-chart-*`）：`chartPalette.css`。
 *
 * 钉三件事：
 * 1. 色板 token 定义在 `:root` / `:root[data-theme='light']`，不依赖祖先带 `.mi-crypto-dashboard`——
 *    酉鸡完整分析等别的路由加载这份样式表就能取色（不另起一套 `--rooster-*` 序列色）。
 * 2. 看板自己的 `cryptoDashboard.css` 通过首行 `@import './chartPalette.css'` 取它，自己不再定义色板
 *    token（一份色板一个 owner，不出现两处可漂移的值）。
 * 3. 酉鸡设计稿的三色（cyan / bull / bear）按设计值收进这一份；除这对 owner 文件外不许在 `products/crypto`
 *    的任何 CSS 里再定义这三枚 token（页面只能 `var(...)` 引用）。
 */
const CRYPTO_ROOT = join(process.cwd(), 'products/crypto')
const INTELLIGENCE_DIR = join(CRYPTO_ROOT, 'desktop/pages/intelligence')
const PALETTE_FILE = 'chartPalette.css'
const DASHBOARD_FILE = 'cryptoDashboard.css'

const DARK = {
  qqq: '#55d69b',
  btc: '#e5ae43',
  eth: '#b994ff',
  dxy: '#7f9ec9',
  gold: '#f2e3a0',
  cyan: '#3dfff0',
  bull: '#5dff9a',
  bear: '#ff6b7a'
} as const

const LIGHT = {
  qqq: '#17835a',
  btc: '#6f3d10',
  eth: '#6b45c4',
  dxy: '#3f6491',
  gold: '#8a6d1f',
  cyan: '#0b8f86',
  bull: '#178a45',
  bear: '#c4334a'
} as const

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//gu, '')

const paletteCss = () => stripComments(readFileSync(join(INTELLIGENCE_DIR, PALETTE_FILE), 'utf8'))
const dashboardCss = () => stripComments(readFileSync(join(INTELLIGENCE_DIR, DASHBOARD_FILE), 'utf8'))
const rawDashboardCss = () => readFileSync(join(INTELLIGENCE_DIR, DASHBOARD_FILE), 'utf8')

function blockOf(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`找不到选择器块：${selector}`)
  const end = css.indexOf('}', start)
  if (end < 0) throw new Error(`选择器块没有闭合：${selector}`)
  return css.slice(start, end)
}

function tokenOf(block: string, name: string): string | undefined {
  const match = new RegExp(`--mi-dashboard-chart-${name}:\\s*([^;]+);`, 'u').exec(block)
  return match?.[1]?.trim()
}

function cssFilesUnder(directory: string, out: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = join(directory, name)
    if (statSync(full).isDirectory()) cssFilesUnder(full, out)
    else if (name.endsWith('.css')) out.push(full)
  }
  return out
}

describe('图表序列色板 owner：chartPalette.css', () => {
  it('深色八枚颜色定义在 :root，值照既有色板与酉鸡设计稿', () => {
    const css = paletteCss()
    expect(css).not.toMatch(/\.mi-crypto-dashboard[^{]*\{[^}]*--mi-dashboard-chart-/u)
    const block = blockOf(css, ':root')
    for (const [name, value] of Object.entries(DARK)) {
      expect(tokenOf(block, name), name).toBe(value)
    }
  })

  it('浅色八枚颜色定义在 :root[data-theme=\'light\']，酉鸡三色为设计稿浅色板原值', () => {
    const css = paletteCss()
    const block = blockOf(css, ":root[data-theme='light']")
    for (const [name, value] of Object.entries(LIGHT)) {
      expect(tokenOf(block, name), name).toBe(value)
    }
  })

  it('看板 css 首行 @import 这份色板，自己不重复定义色板 token', () => {
    expect(rawDashboardCss().split('\n')[0]?.trim()).toBe("@import './chartPalette.css';")
    expect(dashboardCss()).not.toMatch(/--mi-dashboard-chart-[a-z-]+\s*:/u)
  })

  it('酉鸡新三色只在 chartPalette.css 定义一次（页面只能 var() 引用，不复制色值）', () => {
    const owners = cssFilesUnder(CRYPTO_ROOT)
      .filter(file => !file.endsWith(`/${PALETTE_FILE}`))
      .filter(file => /--mi-dashboard-chart-(cyan|bull|bear)\s*:/u.test(stripComments(readFileSync(file, 'utf8'))))
    expect(owners.map(file => file.slice(CRYPTO_ROOT.length + 1))).toEqual([])
    const palette = paletteCss()
    for (const name of ['cyan', 'bull', 'bear']) {
      expect(palette.match(new RegExp(`--mi-dashboard-chart-${name}\\s*:`, 'gu'))).toHaveLength(2)
    }
  })
})
