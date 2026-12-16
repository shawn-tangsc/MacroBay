import { describe, expect, it } from 'vitest'

import {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  type DailyBriefingAiSettings
} from '../schema/dailyBriefingAiSettings'
import { createDailyBriefingAiSettingsStore, createInMemoryDailyBriefingAiSettingsStorage } from './dailyBriefingAiSettingsStore'

const settings = (overrides: Partial<DailyBriefingAiSettings> = {}): DailyBriefingAiSettings => ({
  editorialEnabled: true, providerId: '', modelId: '', webSearchEnabled: false, updatedAt: '2026-10-30T00:00:00.000Z', ...overrides
})

describe('daily briefing AI settings', () => {
  it('rejects a half-bound model and persists a valid one', async () => {
    expect(() => applyDailyBriefingAiSettingsPatch(settings(), { providerId: 'p' }, '2026-10-30T01:00:00.000Z'))
      .toThrow('daily-briefing-model-half-bound')
    expect(createDefaultDailyBriefingAiSettings('2026-10-30T00:00:00.000Z')).toMatchObject({
      editorialEnabled: true, providerId: '', modelId: ''
    })

    const store = createDailyBriefingAiSettingsStore(createInMemoryDailyBriefingAiSettingsStorage(), () => '2026-10-30T01:00:00.000Z')
    const saved = await store.save(settings({ providerId: 'p2', modelId: 'm2' }))
    expect(saved.providerId).toBe('p2')
    expect(await store.getSettings()).toMatchObject({ providerId: 'p2', modelId: 'm2' })
    await expect(store.save(settings({ providerId: 'p' }))).rejects.toThrow('daily-briefing-model-half-bound')
  })
})
