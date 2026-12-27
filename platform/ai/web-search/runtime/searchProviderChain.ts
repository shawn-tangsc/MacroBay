import type {
  WebSearchCapability,
  WebSearchProviderId,
  WebSearchProviderPreset,
  WebSearchSettings
} from '../contracts/webSearchContracts'
import {
  isImplementedWebSearchProviderId,
  webSearchProviderPresets
} from '../providers/webSearchProviderPresets'

/** 免费/自配档的固定顺序（唯一来源）；DeepSeek 激活时自动插在其后。 */
export const searchProviderChainOrder = ['searxng', 'exa', 'bocha', 'tavily', 'jina'] as const

export type SearchProviderChainMember = Readonly<{
  providerId: WebSearchProviderId
  position: number
  autoManaged: boolean
}>

export type BuildSearchProviderChainInput = Readonly<{
  settings: WebSearchSettings
  hasApiKey: (providerId: WebSearchProviderId) => boolean
  deepSeekActive: boolean
  presets?: readonly WebSearchProviderPreset[]
}>

export function providerCapabilityHost(
  preset: WebSearchProviderPreset,
  settings: WebSearchSettings,
  capability: WebSearchCapability
): string {
  const capabilityPreset = preset.capabilities.find((item) => item.feature === capability)
  if (preset.autoManagedByModelProvider !== undefined) return capabilityPreset?.apiHost ?? ''
  const override = settings.providerOverrides[preset.id]
  return override?.capabilities?.[capability]?.apiHost ?? capabilityPreset?.apiHost ?? ''
}

export function isImplementedSearchProvider(preset: WebSearchProviderPreset): boolean {
  return (
    isImplementedWebSearchProviderId(preset.id) &&
    preset.phase === 0 &&
    preset.capabilities.some((capability) => capability.feature === 'searchKeywords')
  )
}

function isConfiguredForSearchChain(
  preset: WebSearchProviderPreset,
  settings: WebSearchSettings,
  hasApiKey: (providerId: WebSearchProviderId) => boolean
): boolean {
  if (preset.requiresApiKey === true) return hasApiKey(preset.id)
  return providerCapabilityHost(preset, settings, 'searchKeywords').trim().length > 0
}

export function buildSearchProviderChain(input: BuildSearchProviderChainInput): readonly SearchProviderChainMember[] {
  const presets = input.presets ?? webSearchProviderPresets
  const chain: SearchProviderChainMember[] = []
  const add = (preset: WebSearchProviderPreset): void => {
    chain.push({
      providerId: preset.id,
      position: chain.length + 1,
      autoManaged: preset.autoManagedByModelProvider !== undefined
    })
  }

  for (const providerId of searchProviderChainOrder) {
    const preset = presets.find((candidate) => candidate.id === providerId)
    if (preset === undefined || !isImplementedSearchProvider(preset)) continue
    if (preset.autoManagedByModelProvider !== undefined) continue
    if (input.settings.providerOverrides[preset.id]?.enabled !== true) continue
    if (!isConfiguredForSearchChain(preset, input.settings, input.hasApiKey)) continue
    add(preset)
  }

  if (input.deepSeekActive) {
    const deepSeek = presets.find((preset) => preset.autoManagedByModelProvider === 'deepseek')
    if (deepSeek !== undefined && isImplementedSearchProvider(deepSeek)) add(deepSeek)
  }
  return chain
}

/** 下一月 1 日 00:00 UTC + 5 分钟缓冲；只作为内部半开重试时刻，不对外宣称。 */
export function nextMonthlyQuotaRetryAt(nowIso: string): string {
  const nowMs = Date.parse(nowIso)
  const now = new Date(nowMs)
  let candidate = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 5, 0, 0)
  if (nowMs >= candidate) {
    candidate = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 5, 0, 0)
  }
  return new Date(candidate).toISOString()
}

export function quotaRetryAtForPreset(
  presetOrId: WebSearchProviderPreset | WebSearchProviderId | undefined,
  nowIso: string
): string | undefined {
  const preset = typeof presetOrId === 'string'
    ? webSearchProviderPresets.find((candidate) => candidate.id === presetOrId)
    : presetOrId
  if (preset?.quotaResetSchedule !== 'monthly') return undefined
  return nextMonthlyQuotaRetryAt(nowIso)
}
