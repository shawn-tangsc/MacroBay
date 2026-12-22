import { describe, expect, it } from 'vitest'

import type { AnalysisSessionProfile } from '../contracts/sessionDialogue'
import {
  configuredSessionProfileIdForRun,
  configuredSessionProfileIdOf,
  configuredSessionProfileOf,
  configuredSessionProfiles,
  configureSessionProfiles
} from './sessionProfiles'

const profile: AnalysisSessionProfile = {
  id: 'session-open',
  questions: [{ id: 'previous', zh: '上一问', en: 'Previous', shape: 'prose', fatal: true, metrics: [] }],
  narrative: { labels: 'session-open', sections: [{ key: 'previous', from: ['previous'] }] },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
}

describe('configured session profiles', () => {
  it('uses the configured profiles and mappings', () => {
    configureSessionProfiles({
      profiles: [profile],
      mappings: {
        triggerKeyProfilePrefixes: [{ prefix: 'signal.weekly.', profileId: 'session-open' }],
        zodiacProfile: [{ zodiacKey: 'scheduledOpen', profileId: 'session-open' }]
      }
    })
    expect(configuredSessionProfiles()['session-open']).toBe(profile)
    expect(configuredSessionProfileOf('session-open')).toBe(profile)
    expect(configuredSessionProfileOf()).toBe(profile)
    expect(configuredSessionProfileIdForRun({ triggerKey: 'signal.weekly.2026-W51' })).toBe('session-open')
    expect(configuredSessionProfileIdForRun({ zodiacKey: 'scheduledOpen' })).toBe('session-open')
    expect(configuredSessionProfileIdOf('scheduledOpen')).toBe('session-open')
    expect(configuredSessionProfileIdOf('unknown')).toBeUndefined()
  })
})
