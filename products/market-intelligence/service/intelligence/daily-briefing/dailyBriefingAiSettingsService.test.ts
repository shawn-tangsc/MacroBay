import { describe, expect, it } from 'vitest'

import { createDailyBriefingAiSettingsService } from './dailyBriefingAiSettingsService'
import { createDailyBriefingAiSettingsStore, createInMemoryDailyBriefingAiSettingsStorage } from './dailyBriefingAiSettingsStore'

function service() {
  return createDailyBriefingAiSettingsService({
    store: createDailyBriefingAiSettingsStore(createInMemoryDailyBriefingAiSettingsStorage(), () => '2026-10-30T01:00:00.000Z')
  })
}

describe('daily briefing AI settings service', () => {
  it('shows only the editorial switch and web-search consent, with no model choice', async () => {
    const api = service()
    expect(await api.getView()).toEqual({
      settings: { editorialEnabled: true, webSearchEnabled: false },
      webSearchSupported: false
    })
    expect(await api.save({ webSearchEnabled: true, webSearchAuthorizedAt: '2026-10-30T01:00:00.000Z' })).toMatchObject({
      settings: { editorialEnabled: true, webSearchEnabled: true, webSearchAuthorizedAt: '2026-10-30T01:00:00.000Z' },
      webSearchSupported: false
    })
  })

  it('turns the editorial layer off while keeping the fact layer', async () => {
    const api = service()
    expect((await api.save({ editorialEnabled: false })).settings.editorialEnabled).toBe(false)
  })
})
