import {
  applyMarketAnalysisSettingsPatch,
  type MarketAnalysisSettings,
  type MarketAnalysisSettingsPatch
} from './marketAnalysisSettings'
import type { MarketAnalysisSettingsStore } from './marketAnalysisSettingsStore'

export type MarketAnalysisSettingsService = Readonly<{
  getSettings: () => Promise<MarketAnalysisSettings>
  /** Applies a patch and returns what was stored. Analysis is written by the zodiac DSH bots. */
  updateSettings: (patch: MarketAnalysisSettingsPatch) => Promise<MarketAnalysisSettings>
}>

export type MarketAnalysisSettingsDependencies = Readonly<{
  store: MarketAnalysisSettingsStore
  now: () => string
}>

export function createMarketAnalysisSettingsService(
  deps: MarketAnalysisSettingsDependencies
): MarketAnalysisSettingsService {
  const getSettings = () => deps.store.getSettings()

  return {
    getSettings,
    async updateSettings(patch) {
      const current = await getSettings()
      const next = applyMarketAnalysisSettingsPatch(current, patch, deps.now())
      return deps.store.save(next)
    }
  }
}
