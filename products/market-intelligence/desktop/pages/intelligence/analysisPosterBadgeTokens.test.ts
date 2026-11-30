import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { analysisPosterModuleBadges, analysisPosterNonModuleBadges } from './analysisPosterBadges'

/**
 * 徽记颜色 token 必须**在这个 CSS 文件里定义过**，缺一个就红。
 *
 * 缺一个的表现不是报错，而是徽记描边画不出来——界面上只是一个没有颜色的框，谁也不会注意到。
 * 这里断的是「定义在不在」，不是「长得对不对」：颜色值归调色板那一份 ownership。
 */
const cssPath = fileURLToPath(new URL('./marketAnalysisWorkspace.css', import.meta.url))

async function badgeTokens(): Promise<string> {
  const css = await readFile(cssPath, 'utf8')
  // 这个文件里 `.mi-analysis-timeline {` 出现多次；徽记块是最后追加的那一个。
  const start = css.lastIndexOf('.mi-analysis-timeline {')
  expect(start).toBeGreaterThanOrEqual(0)
  return css.slice(start, css.indexOf('}', start))
}

describe('analysis poster badge tokens', () => {
  it('defines every module badge token', async () => {
    const block = await badgeTokens()
    for (const badge of Object.values(analysisPosterModuleBadges)) {
      expect(block, badge.colorToken).toContain(`${badge.colorToken}:`)
    }
  })

  it('does not redefine the three shared tokens — they already exist globally', async () => {
    const block = await badgeTokens()
    const shared = new Set(Object.values(analysisPosterNonModuleBadges).map((badge) => badge.colorToken))
    expect([...shared].sort()).toEqual(['--accent', '--info-mark', '--muted'])
    for (const token of shared) expect(block).not.toContain(`${token}:`)
  })

  it('keeps literal colors out of this block (tokens only)', async () => {
    const block = await badgeTokens()
    expect(block).not.toMatch(/#[0-9a-f]{3,8}/i)
  })
})
