/**
 * The reader's switch for the market analysis capability.
 *
 * Analysis is written by the zodiac DSH bots (each uses its own configured model); there is no
 * separate analysis-model setting. Defaults to on so the reader does not have to configure it.
 */
export type MarketAnalysisSettings = Readonly<{
  enabled: boolean
  updatedAt: string
}>

/** What a caller may change. */
export type MarketAnalysisSettingsPatch = Readonly<{
  enabled?: boolean
}>

export const marketAnalysisSettingsPolicy = Object.freeze({
  defaultEnabled: true
})

export function createDefaultMarketAnalysisSettings(
  now = new Date().toISOString(),
  enabled = marketAnalysisSettingsPolicy.defaultEnabled
): MarketAnalysisSettings {
  return { enabled, updatedAt: now }
}

export function normalizeMarketAnalysisSettings(
  input: Partial<MarketAnalysisSettings> | undefined,
  now = new Date().toISOString()
): MarketAnalysisSettings {
  const defaults = createDefaultMarketAnalysisSettings(now)
  return {
    enabled: typeof input?.enabled === 'boolean' ? input.enabled : defaults.enabled,
    updatedAt: typeof input?.updatedAt === 'string' && input.updatedAt ? input.updatedAt : defaults.updatedAt
  }
}

/** The switch that gates work. */
export function isMarketAnalysisEnabled(settings: MarketAnalysisSettings): boolean {
  return settings.enabled
}

export function applyMarketAnalysisSettingsPatch(
  current: MarketAnalysisSettings,
  patch: MarketAnalysisSettingsPatch,
  now: string
): MarketAnalysisSettings {
  return normalizeMarketAnalysisSettings({
    enabled: patch.enabled ?? current.enabled,
    updatedAt: now
  }, now)
}
