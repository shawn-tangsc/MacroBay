import type { DeepSeekActivationResult } from '@platform/ai/providers/deepseekActivation'
import type {
  SafeWebSearchProviderView,
  UpdateWebSearchProviderInput,
  WebSearchCheckProviderRequest,
  WebSearchCheckProviderResponse,
  WebSearchFetchUrlsRequest,
  WebSearchProviderId,
  WebSearchResponse,
  WebSearchRunOptions,
  WebSearchSearchKeywordsRequest,
  WebSearchSettings
} from '../contracts/webSearchContracts'
import { createDefaultWebSearchSettings, normalizeWebSearchSettings } from '../contracts/webSearchSettings'
import { isWebSearchProviderId } from '../contracts/webSearchProviderSchemas'
import { createWebSearchProviderRegistry } from '../providers/WebSearchProviderRegistry'
import {
  createWebSearchCredentialStore,
  type WebSearchCredentialStore,
  type WebSearchProviderSecretView
} from './WebSearchCredentialStore'
import { createWebSearchError, getWebSearchErrorCode, getWebSearchErrorStatus } from './webSearchErrors'
import { createWebSearchProviderResolver } from './WebSearchProviderResolver'
import { buildSearchProviderChain } from './searchProviderChain'
import { buildSearchProviderView } from './searchProviderViews'
import {
  getProviderCheckProbeInput,
  normalizeDefaultProviderPatch,
  normalizeProviderCapabilityHosts,
  normalizeStringList,
  providerConfigurationChanged
} from './searchProviderUpdates'
import {
  createWebSearchProviderStateStore,
  type WebSearchProviderStateStore
} from './webSearchProviderStateStore'
import { runWebSearchFetchUrls, runWebSearchKeywords } from './webSearchServiceRuns'

export type WebSearchServiceDependencies = {
  getSettings?: () => Promise<WebSearchSettings>
  updateSettings?: (settings: WebSearchSettings) => Promise<void>
  credentialStore?: WebSearchCredentialStore
  stateStore?: WebSearchProviderStateStore
  fetch?: typeof fetch
  resolveDeepSeekActivation?: () => Promise<DeepSeekActivationResult>
  now?: () => string
}

export type WebSearchService = {
  listProviderViews: () => Promise<SafeWebSearchProviderView[]>
  getSettings: () => Promise<WebSearchSettings>
  updateSettings: (patch: Partial<WebSearchSettings>) => Promise<WebSearchSettings>
  updateProvider: (input: UpdateWebSearchProviderInput) => Promise<SafeWebSearchProviderView>
  revealProviderApiKey: (providerId: WebSearchProviderId) => Promise<string | null>
  checkProvider: (input: WebSearchCheckProviderRequest, signal?: AbortSignal) => Promise<WebSearchCheckProviderResponse>
  searchKeywords: (input: WebSearchSearchKeywordsRequest, options?: WebSearchRunOptions) => Promise<WebSearchResponse>
  fetchUrls: (input: WebSearchFetchUrlsRequest, options?: WebSearchRunOptions) => Promise<WebSearchResponse>
}

const EMPTY_SAFE_SECRETS: WebSearchProviderSecretView = {
  hasApiKey: false,
  apiKeyPreview: '',
  apiKeyLength: 0,
  hasBasicAuth: false
}

function keyFingerprint(apiKey: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < apiKey.length; index += 1) {
    hash ^= apiKey.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${(hash >>> 0).toString(16)}-${apiKey.length}`
}

export function createWebSearchService(dependencies: WebSearchServiceDependencies = {}): WebSearchService {
  const registry = createWebSearchProviderRegistry()
  const resolver = createWebSearchProviderResolver()
  const credentialStore = dependencies.credentialStore ?? createWebSearchCredentialStore()
  const now = dependencies.now ?? (() => new Date().toISOString())
  const stateStore = dependencies.stateStore ?? createWebSearchProviderStateStore({ now })
  let settingsState = createDefaultWebSearchSettings()
  let lastDeepSeekFingerprint: string | undefined

  async function getSettings(): Promise<WebSearchSettings> {
    const next = dependencies.getSettings ? await dependencies.getSettings() : settingsState
    settingsState = normalizeWebSearchSettings(next)
    return settingsState
  }

  async function currentDeepSeekActivation(): Promise<DeepSeekActivationResult> {
    if (dependencies.resolveDeepSeekActivation === undefined) return { active: false, reason: 'no-provider' }
    try {
      return await dependencies.resolveDeepSeekActivation()
    } catch {
      return { active: false, reason: 'state-error' }
    }
  }

  async function syncDeepSeekRuntimeState(activation: DeepSeekActivationResult): Promise<void> {
    if (!activation.active) {
      if (lastDeepSeekFingerprint !== undefined) await stateStore.clear('deepseek')
      lastDeepSeekFingerprint = undefined
      return
    }
    const fingerprint = keyFingerprint(activation.apiKey)
    if (lastDeepSeekFingerprint !== undefined && lastDeepSeekFingerprint !== fingerprint) {
      await stateStore.clear('deepseek')
    }
    lastDeepSeekFingerprint = fingerprint
  }

  async function collectSafeSecrets(): Promise<Map<WebSearchProviderId, WebSearchProviderSecretView>> {
    const map = new Map<WebSearchProviderId, WebSearchProviderSecretView>()
    await Promise.all(
      registry.listPresets()
        .filter((preset) => preset.autoManagedByModelProvider === undefined)
        .map(async (preset) => {
          map.set(preset.id, await credentialStore.toSafeView(preset.id))
        })
    )
    return map
  }

  async function buildCurrentViews(
    settings: WebSearchSettings,
    activation: DeepSeekActivationResult
  ): Promise<SafeWebSearchProviderView[]> {
    await syncDeepSeekRuntimeState(activation)
    const safeSecrets = await collectSafeSecrets()
    const presets = registry.listPresets()
    const chain = buildSearchProviderChain({
      settings,
      hasApiKey: (providerId) => safeSecrets.get(providerId)?.hasApiKey === true,
      deepSeekActive: activation.active,
      presets
    })
    const positions = new Map(chain.map((member) => [member.providerId, member.position]))
    const runtimeStates = await stateStore.list()
    return presets.map((preset) => {
      const runtimeEntry = runtimeStates.get(preset.id)
      const chainPosition = positions.get(preset.id)
      return buildSearchProviderView({
        preset,
        settings,
        safeSecrets: safeSecrets.get(preset.id) ?? EMPTY_SAFE_SECRETS,
        deepSeekActivation: activation,
        ...(runtimeEntry === undefined ? {} : { runtimeEntry }),
        ...(chainPosition === undefined ? {} : { chainPosition })
      })
    })
  }

  async function listProviderViews(): Promise<SafeWebSearchProviderView[]> {
    const settings = await getSettings()
    const activation = await currentDeepSeekActivation()
    return buildCurrentViews(settings, activation)
  }

  async function updateSettings(patch: Partial<WebSearchSettings>): Promise<WebSearchSettings> {
    const next = normalizeWebSearchSettings({ ...(await getSettings()), ...patch })
    settingsState = next
    await dependencies.updateSettings?.(next)
    return next
  }

  async function revealProviderApiKey(providerId: WebSearchProviderId): Promise<string | null> {
    if (providerId === 'deepseek') {
      throw createWebSearchError(
        'provider_managed_elsewhere',
        'DeepSeek search credentials are managed by model provider settings.'
      )
    }
    return credentialStore.getProviderApiKey(providerId)
  }

  async function createProviderView(providerId: WebSearchProviderId): Promise<SafeWebSearchProviderView> {
    const views = await listProviderViews()
    const view = views.find((candidate) => candidate.id === providerId)
    if (view === undefined) {
      throw createWebSearchError('provider_not_configured', 'Web Search provider is not configured.')
    }
    return view
  }

  async function updateProvider(input: UpdateWebSearchProviderInput): Promise<SafeWebSearchProviderView> {
    if (!isWebSearchProviderId(input.providerId)) {
      throw createWebSearchError('provider_not_configured', 'Web Search provider is not configured.')
    }
    if (input.providerId === 'deepseek') {
      throw createWebSearchError(
        'provider_managed_elsewhere',
        'DeepSeek search is managed by model provider settings.'
      )
    }

    const preset = registry.getPreset(input.providerId)
    if (!preset) {
      throw createWebSearchError('provider_not_configured', 'Web Search provider is not configured.')
    }

    const currentSettings = await getSettings()
    const existingOverride = currentSettings.providerOverrides[input.providerId] ?? {}
    const currentSecrets = await credentialStore.getProviderSecrets(input.providerId)
    const configurationChanged = providerConfigurationChanged(input, existingOverride, currentSecrets)
    const nextOverride = {
      ...existingOverride,
      ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {})
    }

    const capabilities = normalizeProviderCapabilityHosts(input.apiHostByCapability)
    if (Object.keys(capabilities).length > 0) {
      nextOverride.capabilities = {
        ...(existingOverride.capabilities ?? {}),
        ...capabilities
      }
    }

    if (Array.isArray(input.engines)) {
      const engines = normalizeStringList(input.engines)
      if (engines.length > 0) nextOverride.engines = engines
      else delete nextOverride.engines
    }

    if (typeof input.basicAuthUsername === 'string') {
      const username = input.basicAuthUsername.trim()
      if (username) nextOverride.basicAuthUsername = username
      else delete nextOverride.basicAuthUsername
    }

    const defaultPatch = normalizeDefaultProviderPatch(input, currentSettings)
    await updateSettings({
      ...defaultPatch,
      providerOverrides: {
        ...currentSettings.providerOverrides,
        [input.providerId]: nextOverride
      }
    })

    if (input.apiKeys !== undefined || input.basicAuthPassword !== undefined) {
      await credentialStore.updateProviderSecrets(input.providerId, {
        apiKeys: input.apiKeys,
        basicAuthPassword: input.basicAuthPassword,
        preserveExisting: true
      })
    }
    if (configurationChanged) await stateStore.clear(input.providerId)

    return createProviderView(input.providerId)
  }

  async function checkProvider(input: WebSearchCheckProviderRequest, signal?: AbortSignal): Promise<WebSearchCheckProviderResponse> {
    if (signal?.aborted) {
      throw createWebSearchError('abort', 'Web Search request was aborted.')
    }
    if (input.providerId === 'deepseek') {
      return {
        valid: false,
        errorCode: 'provider_managed_elsewhere',
        message: 'DeepSeek search is managed by model provider settings.'
      }
    }
    if (!dependencies.fetch) {
      return {
        valid: false,
        errorCode: 'provider_not_configured',
        message: 'Web Search requires a platform fetch adapter.'
      }
    }

    const settings = await getSettings()
    const currentSecrets = await credentialStore.getProviderSecrets(input.providerId)
    const draftSettings = normalizeWebSearchSettings({
      ...settings,
      providerOverrides: {
        ...settings.providerOverrides,
        [input.providerId]: {
          ...(settings.providerOverrides[input.providerId] ?? {}),
          ...(typeof input.draft?.enabled === 'boolean' ? { enabled: input.draft.enabled } : {}),
          ...(input.draft?.apiHostByCapability
            ? { capabilities: normalizeProviderCapabilityHosts(input.draft.apiHostByCapability) }
            : {}),
          ...(input.draft?.engines ? { engines: normalizeStringList(input.draft.engines) } : {}),
          ...(typeof input.draft?.basicAuthUsername === 'string' && input.draft.basicAuthUsername.trim()
            ? { basicAuthUsername: input.draft.basicAuthUsername.trim() }
            : {})
        }
      }
    })
    const capability = input.capability ?? 'searchKeywords'
    const resolution = resolver.resolve({
      providerId: input.providerId,
      capability,
      settings: draftSettings,
      secrets: {
        apiKeys: input.draft?.apiKeys ?? currentSecrets.apiKeys,
        basicAuthPassword: input.draft?.basicAuthPassword ?? currentSecrets.basicAuthPassword
      }
    })
    if (!resolution.ok) {
      return { valid: false, errorCode: resolution.errorCode, message: resolution.message }
    }

    try {
      const driver = registry.createDriver(resolution.provider)
      const runner = capability === 'searchKeywords' ? driver.searchKeywords : driver.fetchUrls
      if (!runner) {
        return {
          valid: false,
          errorCode: 'provider_unsupported_capability',
          message: 'Web Search provider does not support this capability.'
        }
      }
      await runner(getProviderCheckProbeInput(capability), {
        ...resolution.provider,
        maxResults: 1,
        searchWithDate: false,
        fetch: dependencies.fetch
      }, signal)
      await stateStore.clear(input.providerId)
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        errorCode: getWebSearchErrorCode(error),
        message: error instanceof Error ? error.message : 'Web Search provider check failed.',
        status: getWebSearchErrorStatus(error)
      }
    }
  }

  const runContext = {
    registry,
    resolver,
    credentialStore,
    stateStore,
    ...(dependencies.fetch === undefined ? {} : { fetch: dependencies.fetch }),
    now,
    getSettings,
    currentDeepSeekActivation,
    syncDeepSeekRuntimeState,
    collectSafeSecrets
  }

  return {
    listProviderViews,
    getSettings,
    updateSettings,
    updateProvider,
    revealProviderApiKey,
    checkProvider,
    searchKeywords(input, options) {
      return runWebSearchKeywords(runContext, input, options)
    },
    fetchUrls(input, options) {
      return runWebSearchFetchUrls(runContext, input, options)
    }
  }
}
