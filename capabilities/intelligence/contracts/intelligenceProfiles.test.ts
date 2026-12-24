import { describe, expect, it } from 'vitest'

import {
  INTELLIGENCE_PROFILE_KINDS,
  INTELLIGENCE_PROFILES,
  intelligenceProfileOf
} from './intelligenceProfiles'

describe('intelligenceProfiles：最小四档命名层（r57 P1-4）', () => {
  it('四档闭集：news / hot-topic / blogger-post / daily-digest', () => {
    expect([...INTELLIGENCE_PROFILE_KINDS]).toEqual(['news', 'hot-topic', 'blogger-post', 'daily-digest'])
  })

  it('每档 version=1 且 promptBuilder 指向现有题面；默认行为不变（纯命名，无存储/配置）', () => {
    for (const kind of INTELLIGENCE_PROFILE_KINDS) {
      const profile = intelligenceProfileOf(kind)
      expect(profile.kind).toBe(kind)
      expect(profile.version).toBe(1)
      expect(profile.promptBuilder.length).toBeGreaterThan(0)
      expect(INTELLIGENCE_PROFILES[kind]).toBe(profile)
    }
    expect(INTELLIGENCE_PROFILES.news.promptBuilder).toContain('weighted-score')
    expect(INTELLIGENCE_PROFILES['hot-topic'].promptBuilder).toContain('classify')
    expect(INTELLIGENCE_PROFILES['blogger-post'].promptBuilder).toContain('lead')
    expect(INTELLIGENCE_PROFILES['daily-digest'].promptBuilder).toContain('summary')
  })
})
