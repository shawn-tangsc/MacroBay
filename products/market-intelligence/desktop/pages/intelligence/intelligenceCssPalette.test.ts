import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The light theme remaps the portal palette onto platform tokens in exactly one place.
 *
 * This went wrong twice in the same corner: the block mapped the neutrals and the accent but
 * kept the dark-theme positive / negative / caution values, so on white the numbers read at
 * 1.83:1 and looked washed out. Reading the file is cruder than looking at a screenshot, but it
 * is the only check that cannot miss it again — a missing line fails here.
 */
const dashboardCss = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'),
  'utf8'
)

const portalCss = readFileSync(
  resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/intelligence.css'),
  'utf8'
)

const themeSources = [
  resolve(process.cwd(), 'platform/ui/tokens/tokens.css'),
  resolve(process.cwd(), 'apps/desktop-shell/src/renderer/src/styles.css')
].map((path) => readFileSync(path, 'utf8')).join('\n')

const lightBlock = (() => {
  const start = portalCss.indexOf(":root[data-theme='light'] .mi-intelligence-surface {")
  expect(start).toBeGreaterThan(-1)
  const end = portalCss.indexOf('\n}', start)
  return portalCss.slice(start, end)
})()

/** Every semantic colour the portal palette promises, and the token it must resolve to. */
const required = {
  '--mi-dashboard-line': '--border',
  '--mi-dashboard-surface': '--surface',
  '--mi-dashboard-text': '--text',
  '--mi-dashboard-muted': '--muted',
  '--mi-dashboard-lime': '--accent',
  '--mi-dashboard-positive': '--success',
  '--mi-dashboard-caution': '--caution',
  '--mi-dashboard-negative': '--danger'
} as const

describe('portal palette in the light theme', () => {
  it.each(Object.entries(required))('maps %s to a platform token', (name, token) => {
    const line = lightBlock.split('\n').find((candidate) => candidate.trim().startsWith(`${name}:`))
    expect(line, `${name} is missing from the light remap`).toBeDefined()
    expect(line).toContain(`var(${token})`)
  })

  it('keeps every semantic name pointing at a token the theme layer really defines', () => {
    for (const token of Object.values(required)) {
      expect(themeSources, `${token} is not defined by the theme layer`).toContain(`${token}:`)
    }
  })

  it('gives every chart series a colour, and a light value for every one that fails on white', () => {
    // 三条 series 现在**都在浅色块里有自己的值**：BTC 原来就重映射（它借过 caution，会变棕）；
    // ETH 紫与资金流蓝此前缺席，浅色下仍是深色值（2.40:1 / 1.85:1），补值即不达标。
    // 精确到「合成后 ≥3:1」的判据不在这里，在 `seriesContrast.test.ts`——这里只管「有没有那一行」。
    // The dialog portals to <body>, so these must live on the palette class the dialog carries —
    // a value on the dashboard page would leave the bars transparent in the dialog.
    for (const series of ['--mi-dashboard-etf-funds', '--mi-dashboard-etf-btc', '--mi-dashboard-etf-eth']) {
      expect(portalCss, `${series} is not defined by the portal palette`).toContain(`${series}:`)
      expect(dashboardCss, `${series} must not be defined by the page scope`).not.toContain(`${series}:`)
      expect(lightBlock, `${series} has no light-theme value`).toContain(`${series}:`)
    }
  })

  it('carries no literal colour in the semantic remap', () => {
    // The eight semantic names must resolve to platform tokens. Chart series are allowed their
    // own values: there is no platform token for a chart hue, and the design fixes them.
    // `--ratio-*` 是同一类（多空比三条线自己的色相，2026-12-07 v3 定），所以一起豁免；
    // 它们过不过得了浅色对比度由 `seriesContrast.test.ts` 管，不靠这张表兜。
    const declarations = lightBlock
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--mi-dashboard-etf-'))
      .filter((line) => !line.trim().startsWith('--ratio-'))
      /**
       * 清算热力图三级（用户 2026-12-08 定：青蓝三级、越深越严重）与 etf-/ratio- 同类：
       * 它们是**图系列色**，平台没有对应的 hue token；浅色值要保证 l1 < l2 < l3 且最浅一档可见，
       * 由 `liquidationHeatmapContrast.test.ts` 按对比度守（不是靠这张表兜）。
       */
      .filter((line) => !line.trim().startsWith('--mi-dashboard-liquidation-'))
      .join('\n')
    expect(declarations).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})
