import type {
  DeepSeekActivationInactiveReason,
  DeepSeekActivationResult
} from '@platform/ai/providers/deepseekActivation'
import type {
  WebSearchCapability,
  WebSearchErrorCode,
  WebSearchFetchUrlsRequest,
  WebSearchProviderId,
  WebSearchResponse,
  WebSearchRunOptions,
  WebSearchSearchKeywordsRequest,
  WebSearchSettings
} from '../contracts/webSearchContracts'
import type { WebSearchProviderRegistry } from '../providers/WebSearchProviderRegistry'
import type { ResolvedWebSearchProvider, WebSearchProviderSecrets } from '../providers/WebSearchProviderDriver'
import type { WebSearchCredentialStore, WebSearchProviderSecretView } from './WebSearchCredentialStore'
import { createWebSearchError, getWebSearchErrorCode, type WebSearchAttemptDiagnostic } from './webSearchErrors'
import { normalizeWebSearchKeywords, normalizeWebSearchUrls } from './webSearchInputNormalization'
import { filterWebSearchBlacklist } from './webSearchBlacklist'
import { applyWebSearchPostProcessing } from './webSearchPostProcessing'
import type { WebSearchProviderResolver } from './WebSearchProviderResolver'
import {
  aggregateChainFailure,
  recordProviderFailure,
  runSearchProviderBatch,
  runtimeStatusFailureCode
} from './searchProviderAttempts'
import { buildSearchProviderChain, isImplementedSearchProvider } from './searchProviderChain'
import type { WebSearchProviderStateStore } from './webSearchProviderStateStore'
import { validateWebFetchInputs } from './searchProviderUpdates'

export type WebSearchRunContext = Readonly<{
  registry: WebSearchProviderRegistry
  resolver: WebSearchProviderResolver
  credentialStore: WebSearchCredentialStore
  stateStore: WebSearchProviderStateStore
  fetch?: typeof fetch
  now: () => string
  getSettings: () => Promise<WebSearchSettings>
  currentDeepSeekActivation: () => Promise<DeepSeekActivationResult>
  syncDeepSeekRuntimeState: (activation: DeepSeekActivationResult) => Promise<void>
  collectSafeSecrets: () => Promise<Map<WebSearchProviderId, WebSearchProviderSecretView>>
}>

function deepSeekInactiveError(reason: DeepSeekActivationInactiveReason) {
  if (reason === 'key-unreadable') return createWebSearchError('missing_api_key', 'DeepSeek search key is unreadable.')
  if (reason === 'state-error') return createWebSearchError('provider_not_configured', 'DeepSeek search activation cannot be read.')
  return createWebSearchError('provider_disabled', 'DeepSeek search is not active.')
}

function finalizeResponse(
  providerId: WebSearchProviderId,
  capability: WebSearchCapability,
  normalizedInputs: string[],
  responses: readonly WebSearchResponse[],
  settings: WebSearchSettings
): WebSearchResponse {
  const merged: WebSearchResponse = {
    query: capability === 'searchKeywords' ? normalizedInputs.join(' ') : undefined,
    providerId,
    capability,
    inputs: normalizedInputs,
    results: responses.flatMap((response) => response.results),
    status:
      responses.length === normalizedInputs.length
        ? []
        : [
            {
              phase: 'partial_failure',
              countBefore: normalizedInputs.length,
              countAfter: responses.length
            }
          ]
  }
  const blacklistFiltered = filterWebSearchBlacklist(merged.results, settings.excludeDomains)
  const withBlacklist = {
    ...merged,
    results: blacklistFiltered.results,
    status: [...(merged.status ?? []), ...(blacklistFiltered.status ? [blacklistFiltered.status] : [])]
  }
  return applyWebSearchPostProcessing(withBlacklist, settings.compression)
}

async function runFetchUrls(
  context: WebSearchRunContext,
  inputs: string[],
  providerId: WebSearchFetchUrlsRequest['providerId'],
  options?: WebSearchRunOptions
): Promise<WebSearchResponse> {
  if (options?.signal?.aborted) {
    throw createWebSearchError('abort', 'Web Search request was aborted.')
  }
  const settings = await context.getSettings()
  const normalizedInputs = normalizeWebSearchUrls(inputs, settings.maxResults)
  validateWebFetchInputs(normalizedInputs)
  const effectiveProviderId = providerId ?? settings.defaultFetchProviderId
  const secrets = await context.credentialStore.getProviderSecrets(effectiveProviderId)
  const resolution = context.resolver.resolve({
    providerId: effectiveProviderId,
    capability: 'fetchUrls',
    settings,
    secrets
  })
  if (!resolution.ok) {
    throw createWebSearchError(resolution.errorCode, resolution.message)
  }

  const driver = context.registry.createDriver(resolution.provider)
  const runner = driver.fetchUrls
  if (!runner) {
    throw createWebSearchError('provider_unsupported_capability', 'Web Search provider does not support this capability.')
  }
  if (!context.fetch) {
    throw createWebSearchError('provider_not_configured', 'Web Search requires a platform fetch adapter.')
  }
  const platformFetch = context.fetch
  const settled = await Promise.allSettled(
    normalizedInputs.map((input) =>
      runner(input, {
        ...resolution.provider,
        maxResults: settings.maxResults,
        searchWithDate: settings.searchWithDate,
        fetch: platformFetch
      }, options?.signal)
    )
  )
  const responses = settled
    .filter((result): result is PromiseFulfilledResult<WebSearchResponse> => result.status === 'fulfilled')
    .map((result) => result.value)
  if (responses.length === 0) {
    const firstError = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    const errorCode = firstError && getWebSearchErrorCode(firstError.reason) === 'abort' ? 'abort' : 'partial_failure'
    throw createWebSearchError(errorCode, 'Web Search failed.', firstError?.reason)
  }
  return finalizeResponse(resolution.provider.providerId, 'fetchUrls', normalizedInputs, responses, settings)
}

async function runExplicitSearch(
  context: WebSearchRunContext,
  providerId: WebSearchProviderId,
  normalizedInputs: string[],
  settings: WebSearchSettings,
  options?: WebSearchRunOptions
): Promise<WebSearchResponse> {
  let provider: ResolvedWebSearchProvider
  if (providerId === 'deepseek') {
    const activation = await context.currentDeepSeekActivation()
    await context.syncDeepSeekRuntimeState(activation)
    if (!activation.active) throw deepSeekInactiveError(activation.reason)
    const preset = context.registry.getPreset('deepseek')
    const capabilityPreset = preset?.capabilities.find((item) => item.feature === 'searchKeywords')
    if (preset === null || capabilityPreset?.apiHost === undefined || !isImplementedSearchProvider(preset)) {
      throw createWebSearchError('provider_not_configured', 'DeepSeek search is not configured.')
    }
    provider = {
      providerId: 'deepseek',
      capability: 'searchKeywords',
      apiHost: capabilityPreset.apiHost,
      secrets: { apiKeys: [activation.apiKey] }
    }
  } else {
    const secrets = await context.credentialStore.getProviderSecrets(providerId)
    const resolution = context.resolver.resolve({
      providerId,
      capability: 'searchKeywords',
      settings,
      secrets
    })
    if (!resolution.ok) throw createWebSearchError(resolution.errorCode, resolution.message)
    provider = resolution.provider
  }

  const driver = context.registry.createDriver(provider)
  const runner = driver.searchKeywords
  if (!runner) {
    throw createWebSearchError('provider_unsupported_capability', 'Web Search provider does not support this capability.')
  }
  if (!context.fetch) {
    throw createWebSearchError('provider_not_configured', 'Web Search requires a platform fetch adapter.')
  }
  const platformFetch = context.fetch
  const outcome = await runSearchProviderBatch(
    normalizedInputs,
    (keyword, signal) => runner(keyword, {
      ...provider,
      maxResults: settings.maxResults,
      searchWithDate: settings.searchWithDate,
      fetch: platformFetch
    }, signal),
    options?.signal
  )
  if (outcome.ok) {
    await context.stateStore.clear(providerId)
    return finalizeResponse(providerId, 'searchKeywords', normalizedInputs, outcome.responses, settings)
  }
  if (outcome.code === 'abort') {
    throw createWebSearchError('abort', 'Web Search request was aborted.', outcome.error)
  }
  throw createWebSearchError(outcome.code, 'Web Search failed.', outcome.error)
}

async function runChainSearch(
  context: WebSearchRunContext,
  normalizedInputs: string[],
  settings: WebSearchSettings,
  options?: WebSearchRunOptions
): Promise<WebSearchResponse> {
  const activation = await context.currentDeepSeekActivation()
  await context.syncDeepSeekRuntimeState(activation)
  const safeSecrets = await context.collectSafeSecrets()
  const presets = context.registry.listPresets()
  const chain = buildSearchProviderChain({
    settings,
    hasApiKey: (providerId) => safeSecrets.get(providerId)?.hasApiKey === true,
    deepSeekActive: activation.active,
    presets
  })
  if (chain.length === 0) {
    throw createWebSearchError('provider_not_configured', 'No enabled and configured Web Search provider is available.')
  }
  if (!context.fetch) {
    throw createWebSearchError('provider_not_configured', 'Web Search requires a platform fetch adapter.')
  }
  const platformFetch = context.fetch
  const attempts: WebSearchAttemptDiagnostic[] = []

  for (const member of chain) {
    if (options?.signal?.aborted) {
      throw createWebSearchError('abort', 'Web Search request was aborted.')
    }
    const preset = context.registry.getPreset(member.providerId)
    if (preset === null) continue
    const existingState = await context.stateStore.get(member.providerId)
    if (existingState !== undefined) {
      attempts.push({
        providerId: member.providerId,
        code: runtimeStatusFailureCode(existingState.status)
      })
      continue
    }

    let provider: ResolvedWebSearchProvider | undefined
    let resolveFailureCode: WebSearchErrorCode | undefined
    if (preset.autoManagedByModelProvider === 'deepseek') {
      if (!activation.active) {
        resolveFailureCode = 'provider_disabled'
      } else {
        const capabilityPreset = preset.capabilities.find((item) => item.feature === 'searchKeywords')
        if (capabilityPreset?.apiHost === undefined || !isImplementedSearchProvider(preset)) {
          resolveFailureCode = 'provider_not_configured'
        } else {
          provider = {
            providerId: 'deepseek',
            capability: 'searchKeywords',
            apiHost: capabilityPreset.apiHost,
            secrets: { apiKeys: [activation.apiKey] }
          }
        }
      }
    } else {
      const secrets: WebSearchProviderSecrets = await context.credentialStore.getProviderSecrets(member.providerId)
      const resolution = context.resolver.resolve({
        providerId: member.providerId,
        capability: 'searchKeywords',
        settings,
        secrets
      })
      if (!resolution.ok) resolveFailureCode = resolution.errorCode
      else provider = resolution.provider
    }
    if (provider === undefined) {
      attempts.push({ providerId: member.providerId, code: resolveFailureCode ?? 'provider_not_configured' })
      continue
    }

    const driver = context.registry.createDriver(provider)
    const runner = driver.searchKeywords
    if (!runner) {
      attempts.push({ providerId: member.providerId, code: 'provider_unsupported_capability' })
      continue
    }
    const outcome = await runSearchProviderBatch(
      normalizedInputs,
      (keyword, signal) => runner(keyword, {
        ...provider,
        maxResults: settings.maxResults,
        searchWithDate: settings.searchWithDate,
        fetch: platformFetch
      }, signal),
      options?.signal
    )
    if (outcome.ok) {
      await context.stateStore.clear(member.providerId)
      return finalizeResponse(member.providerId, 'searchKeywords', normalizedInputs, outcome.responses, settings)
    }
    if (outcome.code === 'abort') {
      throw createWebSearchError('abort', 'Web Search request was aborted.', outcome.error)
    }
    attempts.push({ providerId: member.providerId, code: outcome.code })
    await recordProviderFailure({
      providerId: member.providerId,
      code: outcome.code,
      error: outcome.error,
      preset,
      stateStore: context.stateStore,
      now: context.now
    })
  }

  throw createWebSearchError(
    aggregateChainFailure(attempts),
    'Web Search failed.',
    undefined,
    undefined,
    { attempts }
  )
}

export async function runWebSearchKeywords(
  context: WebSearchRunContext,
  input: WebSearchSearchKeywordsRequest,
  options?: WebSearchRunOptions
): Promise<WebSearchResponse> {
  if (options?.signal?.aborted) {
    throw createWebSearchError('abort', 'Web Search request was aborted.')
  }
  const settings = await context.getSettings()
  const normalizedInputs = normalizeWebSearchKeywords(input.keywords, settings.maxResults)
  if (normalizedInputs.length === 0) {
    throw createWebSearchError('invalid_input', 'No search keywords were provided.')
  }
  if (input.providerId !== undefined) {
    return runExplicitSearch(context, input.providerId, normalizedInputs, settings, options)
  }
  return runChainSearch(context, normalizedInputs, settings, options)
}

export async function runWebSearchFetchUrls(
  context: WebSearchRunContext,
  input: WebSearchFetchUrlsRequest,
  options?: WebSearchRunOptions
): Promise<WebSearchResponse> {
  return runFetchUrls(context, input.urls, input.providerId, options)
}
