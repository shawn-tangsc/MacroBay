import { describe, expect, it } from 'vitest'

import {
  applyDailyBriefingAiSettingsPatch,
  createDefaultDailyBriefingAiSettings,
  normalizeDailyBriefingAiSettings,
  type DailyBriefingAiSettings
} from '../schema/dailyBriefingAiSettings'
import { createDailyBriefingAiSettingsStore, createInMemoryDailyBriefingAiSettingsStorage } from './dailyBriefingAiSettingsStore'

const settings = (overrides: Partial<DailyBriefingAiSettings> = {}): DailyBriefingAiSettings => ({
  editorialEnabled: true, webSearchEnabled: false, updatedAt: '2026-10-30T00:00:00.000Z', ...overrides
})

describe('daily briefing AI settings', () => {
  it('persists the editorial switch and web-search consent', async () => {
    expect(createDefaultDailyBriefingAiSettings('2026-10-30T00:00:00.000Z')).toEqual({
      editorialEnabled: true, webSearchEnabled: false, updatedAt: '2026-10-30T00:00:00.000Z'
    })
    expect(applyDailyBriefingAiSettingsPatch(settings(), {
      webSearchEnabled: true, webSearchAuthorizedAt: '2026-10-30T01:00:00.000Z'
    }, '2026-10-30T01:00:00.000Z')).toEqual({
      editorialEnabled: true,
      webSearchEnabled: true,
      webSearchAuthorizedAt: '2026-10-30T01:00:00.000Z',
      updatedAt: '2026-10-30T01:00:00.000Z'
    })

    const store = createDailyBriefingAiSettingsStore(createInMemoryDailyBriefingAiSettingsStorage(), () => '2026-10-30T01:00:00.000Z')
    const saved = await store.save(settings({ editorialEnabled: false }))
    expect(saved.editorialEnabled).toBe(false)
    expect(await store.getSettings()).toMatchObject({ editorialEnabled: false, webSearchEnabled: false })
  })

  it('drops the retired model choice from an old settings file', () => {
    const normalized = normalizeDailyBriefingAiSettings(
      { editorialEnabled: false, webSearchEnabled: true, providerId: 'p', modelId: 'm' } as Partial<DailyBriefingAiSettings>,
      '2026-10-30T01:00:00.000Z'
    )
    expect(normalized).toEqual({ editorialEnabled: false, webSearchEnabled: true, updatedAt: '2026-10-30T01:00:00.000Z' })
  })
})
