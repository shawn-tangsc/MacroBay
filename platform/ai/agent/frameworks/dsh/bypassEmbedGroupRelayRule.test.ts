import { describe, expect, it } from 'vitest'
import { GROUP_RELAY_RULE, buildRosterPlans } from './bypassEmbedDsBotRoster.ts'

describe('群任务接力规矩进 instructions', () => {
  it('白鳞/青鳞/巳蛇 三只的 instructions 里都有「交的是东西，不是计划」与「@ 下一位」', () => {
    const plans = buildRosterPlans({ sharedWriting: '', ids: ['publish-writer-bailin', 'publish-writer-qinglin', 'zodiac-snake'] })
    expect(plans).toHaveLength(3)
    for (const plan of plans) {
      expect(plan.instructions).toContain('交的是东西，不是计划')
      expect(plan.instructions).toContain('@ 下一位')
    }
    expect(GROUP_RELAY_RULE).toContain('收到 + 我这一棒交什么')
  })
})
