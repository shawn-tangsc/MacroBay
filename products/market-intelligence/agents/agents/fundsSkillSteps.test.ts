import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { capitalProfile } from '../../service/intelligence/analysis/analysisSessionProfiles.capital'
import { capitalQuietProfile } from '../../service/intelligence/analysis/analysisSessionCapitalQuietProfile'

/**
 * 未羊的三步判定写在 skill 里，题面里也必须真的问到（用户 2026-12-09 定）。
 *
 * 这不是对模型输出的判断——它只钉**我们自己那份 skill 与题面**：读完 skill 的人和模型看到的是
 * 同一套问题。skill 改了、题面没跟，这一条先红；反过来也一样。
 */
const FUNDS_SKILL = readFileSync(
  join(import.meta.dirname, '../../../..', 'capabilities', 'funds-ledger', 'skills', 'funds', 'SKILL.md'), 'utf8'
)

const question = (profile: typeof capitalProfile | typeof capitalQuietProfile, id: string) =>
  profile.questions.find(entry => entry.id === id)

describe('资金面每一步都同时写在 skill 与题面里', () => {
  it('skill 的三步按「流向 → 持续性 → 背离」出现，顺序不许换', () => {
    const flow = FUNDS_SKILL.indexOf('第一步 流向')
    const persistence = FUNDS_SKILL.indexOf('第二步 持续性')
    const divergence = FUNDS_SKILL.indexOf('第三步 背离')
    expect(flow).toBeGreaterThan(-1)
    expect(persistence).toBeGreaterThan(flow)
    expect(divergence).toBeGreaterThan(persistence)
  })

  it('「单日不算趋势」是写下来的判据，不是口头约定', () => {
    expect(FUNDS_SKILL).toContain('单日不算趋势')
    // 完整版与平静日短版都要接住：1 日只是脚注，长窗口同向才算持续。
    for (const profile of [capitalProfile, capitalQuietProfile]) {
      const text = profile.questions.map(entry => entry.zh).join('\n')
      expect(text).toContain('单日不算趋势')
    }
  })

  it('背离的优先级写在 skill 与题面里：同向一句带过，背离单独说', () => {
    expect(FUNDS_SKILL).toContain('背离才值得说')
    expect(question(capitalProfile, 'divergence')?.zh).toContain('背离要单独说')
  })

  it('每个窗口带自己的数据日：稳定币 7/30、ETF 3/5/20，白名单与题面同口径', () => {
    expect(question(capitalProfile, 'persistence')?.zh).toContain('稳定币 7 日与 30 日')
    expect(question(capitalProfile, 'persistence')?.zh).toContain('ETF 3 日、5 日与 20 日')
    expect(question(capitalProfile, 'persistence')?.zh).toContain('自己的数据日')
    expect(question(capitalProfile, 'persistence')?.metrics).toEqual([
      'change-7d-usd', 'change-30d-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'
    ])
  })
})
