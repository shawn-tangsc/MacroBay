import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 第 1 步：整卡重构要用的三个切片（2026-12-09）。
 *
 * 这张卡原来是**一整幅**美术层，卡头 / 三只表 / 费率 / 多空比 / 价位尺都画在同一张图里，
 * 所以卡头改不成 DOM、字号跟着缩放走、边距对不齐——用户拍板整卡重构。
 *
 * 切片规则：每只表连同它自己的标签与读数单独成一个 SVG（viewBox 贴紧自身），
 * **卡头那几样（头像、标题、OBS、BTC/ETH 药丸）一个都不带**，不是靠 CSS 藏。
 */
const DIR = resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry/cockpit/assets')

const SLICES = [
  { file: 'perp-dial-flow.svg', ids: ['f_faceG', 'lv1', 'lv2', 'lblFlow'] },
  { file: 'perp-dial-risk.svg', ids: ['midDial', 'mv1', 'mv2', 'lblRisk'] },
  { file: 'perp-dial-remain.svg', ids: ['o_faceG', 'rv1', 'rv2', 'lblRemain'] }
] as const

describe('卡面切片（重构第 1 步）', () => {
  for (const slice of SLICES) {
    it(`${slice.file}：自带 viewBox、含本表读数，且不带卡头那几样`, () => {
      const raw = readFileSync(resolve(DIR, slice.file), 'utf8')
      expect(raw).toMatch(/<svg[^>]*viewBox="[\d.]+ [\d.]+ [\d.]+ [\d.]+"/)
      for (const id of slice.ids) expect(raw, `${slice.file} 缺 #${id}`).toContain(`id="${id}"`)
      // 卡头那几样：切片时就不该带（不是靠 CSS 藏）。
      expect(raw).not.toContain('id="lblTitle"')
      expect(raw).not.toContain('id="obsLine"')
      expect(raw).not.toContain('id="tabG"')
    })
  }
})
