import type {
  UpdateWebSearchProviderInput,
  WebSearchCapability,
  WebSearchProviderId,
  WebSearchSafeProviderOverride,
  WebSearchSettings
} from '../contracts/webSearchContracts'
import { isWebSearchCapability, normalizeWebSearchApiHost } from '../contracts/webSearchProviderSchemas'
import { createWebSearchError } from './webSearchErrors'
import { validateWebFetchUrl } from './webSearchUrlSafety'

export function normalizeProviderCapabilityHosts(
  apiHostByCapability: UpdateWebSearchProviderInput['apiHostByCapability']
): NonNullable<NonNullable<WebSearchSettings['providerOverrides'][WebSearchProviderId]>['capabilities']> {
  if (!apiHostByCapability || typeof apiHostByCapability !== 'object') return {}
  const normalized: NonNullable<NonNullable<WebSearchSettings['providerOverrides'][WebSearchProviderId]>['capabilities']> = {}
  for (const [capability, apiHost] of Object.entries(apiHostByCapability)) {
    if (!isWebSearchCapability(capability)) continue
    const normalizedApiHost = normalizeWebSearchApiHost(apiHost)
    if (normalizedApiHost) normalized[capability] = { apiHost: normalizedApiHost }
  }
  return normalized
}

export function normalizeDefaultProviderPatch(
  input: UpdateWebSearchProviderInput,
  settings: WebSearchSettings
): Partial<WebSearchSettings> {
  if (!Array.isArray(input.defaultForCapabilities)) return {}
  const patch: Partial<WebSearchSettings> = {}
  // 搜索默认已取消：旧 IPC 仍接受该字段，但不再改变搜索选路或搜索默认徽标。
  if (input.defaultForCapabilities.includes('fetchUrls')) {
    patch.defaultFetchProviderId = input.providerId
  } else if (settings.defaultFetchProviderId === input.providerId) {
    patch.defaultFetchProviderId = 'fetch'
  }
  return patch
}

export function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return Array.from(new Set(value.flatMap((item) => (typeof item === 'string' && item.trim() ? [item.trim()] : []))))
}

export function getProviderCheckProbeInput(capability: WebSearchCapability): string {
  return capability === 'searchKeywords' ? 'web search check' : 'https://example.com'
}

export function validateWebFetchInputs(inputs: string[]): void {
  for (const input of inputs) {
    const safety = validateWebFetchUrl(input)
    if (!safety.ok) {
      throw createWebSearchError(safety.code, safety.message)
    }
  }
}

function normalizeSecretList(value: readonly string[] | undefined): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => (typeof item === 'string' && item.trim() ? [item.trim()] : []))
}

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export function providerConfigurationChanged(
  input: UpdateWebSearchProviderInput,
  existingOverride: WebSearchSafeProviderOverride | undefined,
  existingSecrets: Readonly<{ apiKeys?: string[]; basicAuthPassword?: string }>
): boolean {
  if (input.apiKeys !== undefined) {
    if (!sameStringList(normalizeSecretList(input.apiKeys), normalizeSecretList(existingSecrets.apiKeys))) return true
  }
  if (typeof input.basicAuthPassword === 'string') {
    const next = input.basicAuthPassword.trim() || undefined
    if (next !== (existingSecrets.basicAuthPassword?.trim() || undefined)) return true
  }
  if (typeof input.basicAuthUsername === 'string') {
    const next = input.basicAuthUsername.trim()
    if (next !== (existingOverride?.basicAuthUsername ?? '')) return true
  }
  if (Array.isArray(input.engines)) {
    const next = normalizeStringList(input.engines)
    const previous = existingOverride?.engines ?? []
    if (!sameStringList(next, previous)) return true
  }
  if (input.apiHostByCapability !== undefined) {
    const nextHosts = normalizeProviderCapabilityHosts(input.apiHostByCapability)
    for (const [capability, nextOverride] of Object.entries(nextHosts)) {
      const previousHost = existingOverride?.capabilities?.[capability as WebSearchCapability]?.apiHost
      if (previousHost !== nextOverride.apiHost) return true
    }
  }
  return false
}
