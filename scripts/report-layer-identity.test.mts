import { describe, expect, it } from 'vitest'

import {
  BULK_THRESHOLD,
  PRODUCT_IDENTITY,
  classifyCommits,
  commitFiles,
  matchesProductIdentity
} from './report-layer-identity.mts'

/**
 * G7 报告的两条判据自己会判（v3 §6.1 / §4.4 第 1 条）。
 *
 * 报告不是守卫，但「报告的判据坏了」和「守卫坏了」一样危险：印一排 0 会被读成「都干净」。
 * 所以这里钉两件事：② 的批量分档确实把大提交排掉，① 的正则确实不再认岗位角色名。
 */

describe('G7 ②：批量提交不计入活跃', () => {
  it('≥ 阈值的进 bulk，其余才算活跃（阈值本身算批量）', () => {
    const activity = classifyCommits(
      ['tiny', 'edge', 'big', 'huge'],
      new Map([
        ['tiny', 36],
        ['edge', BULK_THRESHOLD],
        ['big', 117],
        ['huge', 2944]
      ])
    )
    expect(activity.edit).toBe(1)
    expect(activity.bulk).toEqual([
      { sha: 'edge', files: BULK_THRESHOLD },
      { sha: 'big', files: 117 },
      { sha: 'huge', files: 2944 }
    ])
  })

  it('对真实发布批 c42ce4938 实测：一笔 2944 个文件，按 bulk 排掉、不算活跃', () => {
    // 它是单亲 squash（不是 merge），`--no-merges` 排不掉——只有规模档能排，这条用例钉的就是这一点。
    const files = commitFiles('c42ce4938')
    expect(files).toBeGreaterThanOrEqual(BULK_THRESHOLD)
    const activity = classifyCommits(['c42ce4938'], new Map([['c42ce4938', files]]))
    expect(activity.edit).toBe(0)
    expect(activity.bulk).toEqual([{ sha: 'c42ce4938', files }])
  })
})

describe('G7 ①：岗位角色名不算产品身份', () => {
  it('不再把 zodiac / 十二生肖 当身份符号', () => {
    expect(matchesProductIdentity("import { rat } from './agents/zodiac/rat'")).toBe(false)
    expect(matchesProductIdentity('const hall = "十二生肖殿"')).toBe(false)
    expect(PRODUCT_IDENTITY.source).not.toMatch(/zodiac|十二生肖/u)
  })

  it('仍认四类身份符号：殿/演职员、文案键、页面路径、i18n 表', () => {
    expect(matchesProductIdentity("import type { Actors } from '../../contracts/workLogActors'")).toBe(true)
    expect(matchesProductIdentity('label: text.productText.title')).toBe(true)
    expect(matchesProductIdentity("import { page } from '../../desktop/pages/intelligence'")).toBe(true)
    expect(matchesProductIdentity("import { mi } from '../../desktop/shared/i18n/text/mi'")).toBe(true)
  })
})
