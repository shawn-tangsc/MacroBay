import type {
  SafeWebSearchProviderView,
  WebSearchCapability,
  WebSearchProviderPreset,
  WebSearchProviderStatus,
  WebSearchSettings
} from '../contracts/webSearchContracts'
import { isImplementedWebSearchProviderId } from '../providers/webSearchProviderPresets'
import type { DeepSeekActivationResult } from '../../providers/deepseekActivation'
import type { WebSearchProviderSecretView } from './WebSearchCredentialStore'
import type { WebSearchProviderStateEntry } from './webSearchProviderStateStore'
import { providerCapabilityHost } from './searchProviderChain'

export type BuildSearchProviderViewInput = Readonly<{
  preset: WebSearchProviderPreset
  settings: WebSearchSettings
  safeSecrets: WebSearchProviderSecretView
  runtimeEntry?: WebSearchProviderStateEntry
  chainPosition?: number
  deepSeekActivation: DeepSeekActivationResult
}>

function runtimeStatusOf(entry: WebSearchProviderStateEntry | undefined): WebSearchProviderStatus | undefined {
  if (entry === undefined) return undefined
  switch (entry.status) {
    case 'credential_unavailable':
      return 'credential_unavailable'
    case 'free_quota_exhausted':
      return 'free_quota_exhausted'
    case 'paid_balance_insufficient':
      return 'paid_balance_insufficient'
    case 'temporarily_unavailable':
      return 'temporarily_unavailable'
  }
}

export function buildSearchProviderView(input: BuildSearchProviderViewInput): SafeWebSearchProviderView {
  const { preset, settings, runtimeEntry, chainPosition, deepSeekActivation } = input
  const autoManaged = preset.autoManagedByModelProvider !== undefined
  const implemented = isImplementedWebSearchProviderId(preset.id)
  const override = settings.providerOverrides[preset.id]
  const enabled = autoManaged ? false : override?.enabled === true
  const apiHostByCapability: Partial<Record<WebSearchCapability, string>> = {}
  for (const capability of ['searchKeywords', 'fetchUrls'] as const) {
    if (!preset.capabilities.some((item) => item.feature === capability)) continue
    apiHostByCapability[capability] = providerCapabilityHost(preset, settings, capability)
  }
  const defaultForCapabilities: WebSearchCapability[] =
    settings.defaultFetchProviderId === preset.id ? ['fetchUrls'] : []
  const safeSecrets = autoManaged
    ? { hasApiKey: false, apiKeyPreview: '', apiKeyLength: 0, hasBasicAuth: false }
    : input.safeSecrets

  let search: SafeWebSearchProviderView['search']
  const supportsSearch = preset.capabilities.some((capability) => capability.feature === 'searchKeywords')
  if (implemented && preset.phase === 0 && supportsSearch) {
    const configured = autoManaged
      ? deepSeekActivation.active
      : enabled && (preset.requiresApiKey === true
          ? safeSecrets.hasApiKey
          : providerCapabilityHost(preset, settings, 'searchKeywords').trim().length > 0)
    let status: WebSearchProviderStatus
    if (autoManaged && !deepSeekActivation.active) status = 'inactive'
    else if (!autoManaged && !enabled) status = 'disabled'
    else if (!configured) status = 'unconfigured'
    else status = runtimeStatusOf(runtimeEntry) ?? 'available'
    const resetAt = status === 'inactive' || status === 'disabled' || status === 'unconfigured'
      ? undefined
      : runtimeEntry?.resetAt
    search = {
      inChain: chainPosition !== undefined,
      ...(chainPosition === undefined ? {} : { position: chainPosition }),
      status,
      ...(resetAt === undefined ? {} : { resetAt }),
      autoManaged
    }
  }

  return {
    id: preset.id,
    name: preset.name,
    type: preset.type,
    capabilities: preset.capabilities,
    enabled,
    apiHostByCapability,
    hasApiKey: safeSecrets.hasApiKey,
    apiKeyPreview: safeSecrets.apiKeyPreview,
    apiKeyLength: safeSecrets.apiKeyLength,
    hasBasicAuth: safeSecrets.hasBasicAuth,
    defaultForCapabilities,
    phase: preset.phase,
    implemented,
    ...(search === undefined ? {} : { search })
  }
}
