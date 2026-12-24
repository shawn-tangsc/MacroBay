import { describe, expect, it } from 'vitest'

import type { AnalysisSessionProfile } from '../contracts/sessionDialogue'
import {
  sessionProfileIdForRun,
  sessionProfileMappingsFromContributions,
  sessionProfilesFromContributions
} from './sessionProfiles'

const profile: AnalysisSessionProfile = {
  id: 'demo-profile',
  questions: [{
    id: 'previous', zh: '上一问', en: 'Previous', shape: 'prose', fatal: true, metrics: []
  }],
  narrative: {
    labels: 'session-open',
    sections: [{ key: 'previous', from: ['previous'] }]
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
}

describe('sessionProfiles', () => {
  it('collects profile objects and ignores legacy profile id strings', () => {
    const profiles = sessionProfilesFromContributions([
      { slots: { dialogue: { profiles: ['legacy-id'] } } },
      { slots: { dialogue: { profiles: [profile] } } }
    ])
    expect(Object.keys(profiles)).toEqual(['demo-profile'])
    expect(profiles['demo-profile']).toBe(profile)
  })

  it('routes a run by longest trigger prefix first, then by zodiac key', () => {
    const mappings = {
      triggerKeyProfilePrefixes: [
        { prefix: 'signal.market-state.', profileId: 'market-state' },
        { prefix: 'signal.market-state.weekly.', profileId: 'market-state-weekly' }
      ],
      zodiacProfile: [{ zodiacKey: 'scheduledOpen', profileId: 'session-open' }]
    }
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'signal.market-state.weekly.2026-W51' }))
      .toBe('market-state-weekly')
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'schedule.asia.open', zodiacKey: 'scheduledOpen' }))
      .toBe('session-open')
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'manual.refresh' })).toBeUndefined()
  })

  it('moduleId-scoped prefixes: manual.refresh + ust-rates picks ust-rates, others keep zodiac fallback', () => {
    const mappings = {
      triggerKeyProfilePrefixes: [
        { prefix: 'manual.refresh', moduleId: 'ust-rates', profileId: 'ust-rates' },
        { prefix: 'manual.refresh', moduleId: 'other', profileId: 'other-profile' }
      ],
      zodiacProfile: [{ zodiacKey: 'macro-calendar', profileId: 'calendar-event' }]
    }
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar', moduleId: 'ust-rates' }))
      .toBe('ust-rates')
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar', moduleId: 'other' }))
      .toBe('other-profile')
    // 不带模块身份 / 其它模块：不落 ust-rates，按 zodiacKey 回落
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar' }))
      .toBe('calendar-event')
    expect(sessionProfileIdForRun(mappings, { triggerKey: 'manual.refresh', zodiacKey: 'macro-calendar', moduleId: 'x' }))
      .toBe('calendar-event')
  })

  it('collects selection mappings from capability dialogue declarations', () => {
    const mappings = sessionProfileMappingsFromContributions([
      {
        slots: {
          dialogue: {
            profiles: [profile],
            triggerKeyProfilePrefixes: [{ prefix: 'signal.weekly.', profileId: 'weekly' }],
            zodiacProfile: [{ zodiacKey: 'scheduledOpen', profileId: 'session-open' }]
          }
        }
      }
    ])
    expect(mappings.triggerKeyProfilePrefixes).toEqual([{ prefix: 'signal.weekly.', profileId: 'weekly' }])
    expect(mappings.zodiacProfile).toEqual([{ zodiacKey: 'scheduledOpen', profileId: 'session-open' }])
  })
})
