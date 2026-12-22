import { describe, expect, it } from 'vitest'

import { activationGroupSourceViolations, agentRegistry, panelRegistry } from './activationRegistry'

describe('activationRegistry', () => {
  it('activation groups point at known sources and panels point at known agents (red/green)', () => {
    const sources = new Set(agentRegistry.flatMap(agent => agent.groups.flatMap(group => group.sourceIds)))
    // 自洽：把静态列表当已知源时守卫通过（每组 id 都已登记在这里）。
    expect(activationGroupSourceViolations({
      agents: agentRegistry,
      panels: panelRegistry,
      knownSourceIds: [...sources]
    })).toEqual([])
    // 少一个真实源 → 红，并点名分组与源。
    const missing = 'alternative-fear-greed'
    expect(activationGroupSourceViolations({
      agents: agentRegistry,
      panels: panelRegistry,
      knownSourceIds: [...sources].filter(id => id !== missing)
    })).toEqual([`crypto/fear-greed/${missing}`])
    // 面板指向不在 Agent 表里的 agent → 红。
    expect(activationGroupSourceViolations({
      agents: [],
      panels: panelRegistry,
      knownSourceIds: [...sources]
    })).toEqual(['panel:dashboard/crypto', 'panel:economic-calendar/crypto'])
  })
})
