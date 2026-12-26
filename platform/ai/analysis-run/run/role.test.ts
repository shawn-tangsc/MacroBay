import { afterEach, describe, expect, it } from 'vitest'

import { analysisAuthorFor, configureAnalysisAuthors, registerAnalysisAuthorForRole, resetAnalysisAuthors } from './authors'
import { createAnalysisRoleResolver } from './role'

const roles = [
  { zodiacKey: 'rooster', agentId: 'agent-rooster', skillIds: ['skill-rooster'] },
  { zodiacKey: 'rat', agentId: 'agent-rat', skillIds: [] },
  { zodiacKey: 'dragon', agentId: 'agent-dragon', skillIds: ['skill-dragon'] },
  { zodiacKey: 'ox', agentId: 'agent-ox', skillIds: [] }
]

const projection = [
  {
    capabilityId: 'open', analysisKind: 'market', analysisId: 'session-open',
    agentRole: { agentId: 'agent-rooster', roleKey: 'rooster' },
    triggerKeys: [
      { prefix: 'schedule.asia.open', category: 'open', moduleId: 'session-open' },
      { prefix: 'schedule.europe.open', category: 'open', moduleId: 'session-open' },
      { prefix: 'schedule.us.open', category: 'open', moduleId: 'session-open' },
      { prefix: 'manual.refresh', category: 'manual', moduleId: 'session-open' }
    ]
  },
  {
    capabilityId: 'market', analysisKind: 'market', analysisId: 'market-state',
    agentRole: { agentId: 'agent-rat', roleKey: 'rat' },
    triggerKeys: [{ prefix: 'signal.market-state.', category: 'market', moduleId: 'market-state' }]
  },
  {
    capabilityId: 'market-open', analysisKind: 'market', analysisId: 'daily-strategy',
    agentRole: { agentId: 'agent-rooster', roleKey: 'rooster' },
    triggerKeys: [
      { prefix: 'schedule.daily.open', category: 'open', moduleId: null },
      { prefix: 'market-open.intraday-review', category: 'intradayReview', moduleId: null }
    ]
  },
  {
    capabilityId: 'research', analysisKind: 'market', analysisId: 'ust-rates',
    agentRole: { agentId: 'agent-dragon', roleKey: 'dragon' },
    triggerKeys: [
      { prefix: 'signal.ust-rates.curve-shift', category: 'rates', moduleId: 'ust-rates' },
      { prefix: 'signal.ust-rates.', category: 'rates', moduleId: 'ust-rates' }
    ]
  },
  {
    capabilityId: 'calendar', analysisKind: 'market', analysisId: 'calendar',
    agentRole: { agentId: 'agent-ox', roleKey: 'ox' },
    triggerKeys: [
      { prefix: 'calendar.refresh', category: 'calendar', moduleId: 'calendar' },
      { prefix: 'signal.calendar.', category: 'calendar', moduleId: 'calendar' }
    ]
  }
]

describe('platform dsh role resolver', () => {
  const resolver = createAnalysisRoleResolver({ roles, projection, moduleBeforeSignal: ['calendar'] })
  afterEach(() => {
    resetAnalysisAuthors()
    configureAnalysisAuthors(undefined)
  })

  it('routes session open and reader manual runs to the scheduled-open role', () => {
    for (const key of ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open', 'manual.refresh', 'manual.initial']) {
      expect(resolver.roleForTrigger(key), key).toMatchObject({ zodiacKey: 'rooster', agentId: 'agent-rooster' })
    }
    expect(resolver.roleForTrigger('manual.refresh', 'market-state')).toMatchObject({ zodiacKey: 'rat' })
  })

  it('routes module-neutral exact triggers to the declared role', () => {
    expect(resolver.roleForTrigger('schedule.daily.open')).toMatchObject({ zodiacKey: 'rooster', agentId: 'agent-rooster' })
    expect(resolver.roleForTrigger('market-open.intraday-review')).toMatchObject({ zodiacKey: 'rooster', agentId: 'agent-rooster' })
  })

  it('module-neutral exact triggers resolve to a registered analysis author', () => {
    configureAnalysisAuthors({
      roleForZodiacKey: (zodiacKey) => resolver.roleForZodiacKey(zodiacKey),
      roleForTrigger: (triggerKey, moduleId) => resolver.roleForTrigger(triggerKey, moduleId),
      allowedToolsFor: () => undefined,
      buildTaskMessages: () => []
    })
    registerAnalysisAuthorForRole({ zodiacKey: 'rooster', timeoutMs: 1_000, resolveRuntime: async () => ({}) as never })
    expect(analysisAuthorFor({ analysisKind: 'market', triggerKey: 'schedule.daily.open', moduleId: null })).toBeDefined()
    expect(analysisAuthorFor({ analysisKind: 'market', triggerKey: 'market-open.intraday-review', moduleId: null })).toBeDefined()
  })

  it('keeps exact keys of a self-exact capability and resolves signal/module reruns', () => {
    expect(resolver.roleForTrigger('signal.ust-rates.curve-shift')).toMatchObject({ zodiacKey: 'dragon' })
    expect(resolver.roleForTrigger('signal.ust-rates.curve')).toBeUndefined()
    expect(resolver.roleForTrigger('signal.market-state.sharp-move')).toMatchObject({ zodiacKey: 'rat' })
    expect(resolver.roleForTrigger('manual.refresh', 'market-state')).toMatchObject({ zodiacKey: 'rat' })
    expect(resolver.roleForTrigger('manual.refresh', 'calendar')).toMatchObject({ zodiacKey: 'ox' })
    expect(resolver.roleForTrigger('signal.unknown.x')).toBeUndefined()
    expect(resolver.roleForTrigger(undefined)).toBeUndefined()
  })

  it('derives author keys in role order, module map, and answers roleForZodiacKey from injected roles only', () => {
    expect(resolver.authorZodiacKeys).toEqual(['rooster', 'rat', 'dragon', 'ox'])
    expect(resolver.moduleZodiac['market-state']).toBe('rat')
    expect(resolver.roleForZodiacKey('ox')).toEqual({ zodiacKey: 'ox', agentId: 'agent-ox' })
    expect(resolver.roleForZodiacKey('missing')).toBeUndefined()
  })
})
