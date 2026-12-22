import { describe, expect, it } from 'vitest'

import { createMarketAnalysisSettingsService } from '@platform/settings/store/marketAnalysisSettingsService'
import { createInMemoryMarketAnalysisSettingsStorage, createMarketAnalysisSettingsStore } from '@platform/settings/store/marketAnalysisSettingsStore'

const NOW = '2026-10-22T15:00:00.000Z'

function serviceFor(initial?: Parameters<typeof createInMemoryMarketAnalysisSettingsStorage>[0]) {
  const storage = createInMemoryMarketAnalysisSettingsStorage(initial)
  const store = createMarketAnalysisSettingsStore(storage, () => NOW)
  return createMarketAnalysisSettingsService({ store, now: () => NOW })
}

describe('marketAnalysisSettingsService', () => {
  it('starts enabled by default and needs no model configuration', async () => {
    const service = serviceFor()
    expect(await service.getSettings()).toMatchObject({ enabled: true, updatedAt: NOW })
  })

  it('persists the on/off switch without requiring any model', async () => {
    const service = serviceFor()
    expect(await service.updateSettings({ enabled: false })).toMatchObject({ enabled: false, updatedAt: NOW })
    expect(await service.updateSettings({ enabled: true })).toMatchObject({ enabled: true, updatedAt: NOW })
  })
})
