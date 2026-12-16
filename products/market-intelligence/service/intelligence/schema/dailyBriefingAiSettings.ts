/**
 * The reader's editorial switch and web-search consent for the daily brief.
 *
 * The editor runs in Rabbit's DSH session, which decides the model; there is no per-brief model
 * choice. A background brief may spend one model call, so the reader can also turn the editorial
 * layer off and keep the fact layer.
 */
export type DailyBriefingAiSettings = Readonly<{
  editorialEnabled: boolean
  webSearchEnabled: boolean
  webSearchAuthorizedAt?: string
  updatedAt: string
}>

export type DailyBriefingAiSettingsPatch = Readonly<{
  editorialEnabled?: boolean
  webSearchEnabled?: boolean
  webSearchAuthorizedAt?: string
}>

export const dailyBriefingAiSettingsPolicy = Object.freeze({
  defaultEditorialEnabled: true
})

export function createDefaultDailyBriefingAiSettings(now = new Date().toISOString()): DailyBriefingAiSettings {
  return { editorialEnabled: dailyBriefingAiSettingsPolicy.defaultEditorialEnabled, webSearchEnabled: false, updatedAt: now }
}

export function normalizeDailyBriefingAiSettings(
  input: Partial<DailyBriefingAiSettings> | undefined,
  now = new Date().toISOString()
): DailyBriefingAiSettings {
  const defaults = createDefaultDailyBriefingAiSettings(now)
  return {
    editorialEnabled: typeof input?.editorialEnabled === 'boolean' ? input.editorialEnabled : defaults.editorialEnabled,
    webSearchEnabled: typeof input?.webSearchEnabled === 'boolean' ? input.webSearchEnabled : false,
    ...(typeof input?.webSearchAuthorizedAt === 'string' && input.webSearchAuthorizedAt ? { webSearchAuthorizedAt: input.webSearchAuthorizedAt } : {}),
    updatedAt: typeof input?.updatedAt === 'string' && input.updatedAt ? input.updatedAt : defaults.updatedAt
  }
}

export function applyDailyBriefingAiSettingsPatch(
  current: DailyBriefingAiSettings,
  patch: DailyBriefingAiSettingsPatch,
  now: string
): DailyBriefingAiSettings {
  return normalizeDailyBriefingAiSettings({
    editorialEnabled: patch.editorialEnabled ?? current.editorialEnabled,
    webSearchEnabled: patch.webSearchEnabled ?? current.webSearchEnabled,
    ...(patch.webSearchAuthorizedAt ?? current.webSearchAuthorizedAt ? { webSearchAuthorizedAt: patch.webSearchAuthorizedAt ?? current.webSearchAuthorizedAt } : {}),
    updatedAt: now
  }, now)
}
