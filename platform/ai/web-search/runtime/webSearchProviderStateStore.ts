import type { WebSearchProviderId } from '../contracts/webSearchContracts'
import { isWebSearchProviderId } from '../contracts/webSearchProviderSchemas'

export const WEB_SEARCH_BALANCE_COOLDOWN_MS = 30 * 60_000
export const WEB_SEARCH_RATE_LIMIT_DEFAULT_MS = 60_000
export const WEB_SEARCH_RATE_LIMIT_MIN_MS = 5_000
export const WEB_SEARCH_RATE_LIMIT_MAX_MS = 300_000
export const WEB_SEARCH_TRANSIENT_COOLDOWN_MS = 60_000

export type WebSearchProviderRuntimeStatus =
  | 'free_quota_exhausted'
  | 'paid_balance_insufficient'
  | 'temporarily_unavailable'
  | 'credential_unavailable'

export type WebSearchProviderStateEntry = Readonly<{
  status: WebSearchProviderRuntimeStatus
  observedAt: string
  /** 内部半开重试时刻，不通过视图对外给。 */
  retryAt?: string
  /** 仅当提供方响应明确给出恢复时刻时出现；只有它透出到视图 search.resetAt；内部退避时间用 until。 */
  resetAt?: string
  /** 内存态的内部冷却到期时刻（skip 用），不参与持久化。 */
  until?: string
}>

export type WebSearchProviderStateTiming = Readonly<{
  retryAt?: string
  resetAt?: string
}>

export type WebSearchPersistedProviderState = Readonly<{
  status: 'free_quota_exhausted'
  observedAt: string
  retryAt?: string
  resetAt?: string
}>

export type WebSearchProviderStateDocument = Readonly<{
  version: 1
  providers: Readonly<Partial<Record<WebSearchProviderId, WebSearchPersistedProviderState>>>
}>

export type WebSearchProviderStateStorage = Readonly<{
  read: () => Promise<unknown>
  write: (state: WebSearchProviderStateDocument) => Promise<void>
}>

export type WebSearchProviderStateStoreOptions = Readonly<{
  storage?: WebSearchProviderStateStorage
  now?: () => string
  onPersistError?: (error: unknown) => void
}>

export type WebSearchProviderStateStore = Readonly<{
  get: (providerId: WebSearchProviderId) => Promise<WebSearchProviderStateEntry | undefined>
  list: () => Promise<ReadonlyMap<WebSearchProviderId, WebSearchProviderStateEntry>>
  recordQuotaExhausted: (providerId: WebSearchProviderId, timing?: WebSearchProviderStateTiming) => Promise<void>
  recordBalanceInsufficient: (providerId: WebSearchProviderId) => Promise<void>
  recordRateLimited: (providerId: WebSearchProviderId, retryAfterMs?: number) => Promise<void>
  recordTransientFailure: (providerId: WebSearchProviderId) => Promise<void>
  recordCredentialUnavailable: (providerId: WebSearchProviderId) => Promise<void>
  clear: (providerId: WebSearchProviderId) => Promise<void>
}>

type StoredEntry = Readonly<{
  entry: WebSearchProviderStateEntry
  persisted: boolean
}>

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u

function isValidIsoUtc(value: unknown): value is string {
  return typeof value === 'string' && ISO_UTC_RE.test(value) && Number.isFinite(Date.parse(value))
}

function toDocument(entries: ReadonlyMap<WebSearchProviderId, StoredEntry>): WebSearchProviderStateDocument {
  const providers: Partial<Record<WebSearchProviderId, WebSearchPersistedProviderState>> = {}
  for (const [providerId, stored] of entries) {
    if (!stored.persisted || stored.entry.status !== 'free_quota_exhausted') continue
    providers[providerId] = {
      status: 'free_quota_exhausted',
      observedAt: stored.entry.observedAt,
      ...(stored.entry.retryAt === undefined ? {} : { retryAt: stored.entry.retryAt }),
      ...(stored.entry.resetAt === undefined ? {} : { resetAt: stored.entry.resetAt })
    }
  }
  return { version: 1, providers }
}

function normalizeDocument(raw: unknown): Map<WebSearchProviderId, StoredEntry> {
  const normalized = new Map<WebSearchProviderId, StoredEntry>()
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return normalized
  const document = raw as { version?: unknown; providers?: unknown }
  if (document.version !== 1) return normalized
  if (document.providers === null || typeof document.providers !== 'object' || Array.isArray(document.providers)) {
    return normalized
  }
  for (const [providerId, value] of Object.entries(document.providers)) {
    if (!isWebSearchProviderId(providerId)) continue
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const candidate = value as Record<string, unknown>
    if (candidate.status !== 'free_quota_exhausted') continue
    if (!isValidIsoUtc(candidate.observedAt)) continue
    if (candidate.retryAt !== undefined && !isValidIsoUtc(candidate.retryAt)) continue
    if (candidate.resetAt !== undefined && !isValidIsoUtc(candidate.resetAt)) continue
    normalized.set(providerId, {
      entry: {
        status: 'free_quota_exhausted',
        observedAt: candidate.observedAt,
        ...(candidate.retryAt === undefined ? {} : { retryAt: candidate.retryAt }),
        ...(candidate.resetAt === undefined ? {} : { resetAt: candidate.resetAt })
      },
      persisted: true
    })
  }
  return normalized
}

function isExpired(entry: WebSearchProviderStateEntry, nowMs: number): boolean {
  if (entry.retryAt !== undefined && Date.parse(entry.retryAt) <= nowMs) return true
  if (entry.resetAt !== undefined && Date.parse(entry.resetAt) <= nowMs) return true
  if (entry.until !== undefined && Date.parse(entry.until) <= nowMs) return true
  return false
}

export function createWebSearchProviderStateStore(
  options: WebSearchProviderStateStoreOptions = {}
): WebSearchProviderStateStore {
  const entries = new Map<WebSearchProviderId, StoredEntry>()
  const nowIso = options.now ?? (() => new Date().toISOString())
  let loadPromise: Promise<void> | undefined
  let persistChain: Promise<void> = Promise.resolve()

  function ensureLoaded(): Promise<void> {
    if (loadPromise === undefined) {
      loadPromise = (async () => {
        let raw: unknown
        try {
          raw = options.storage === undefined ? undefined : await options.storage.read()
        } catch {
          raw = undefined
        }
        for (const [providerId, stored] of normalizeDocument(raw)) entries.set(providerId, stored)
      })()
    }
    return loadPromise
  }

  function persistCurrent(): Promise<void> {
    if (options.storage === undefined) return Promise.resolve()
    const snapshot = toDocument(entries)
    persistChain = persistChain.then(async () => {
      try {
        await options.storage?.write(snapshot)
      } catch (error) {
        options.onPersistError?.(error)
      }
    })
    return persistChain
  }

  async function purgeExpired(nowMs: number): Promise<void> {
    let persistedChanged = false
    for (const [providerId, stored] of [...entries]) {
      if (!isExpired(stored.entry, nowMs)) continue
      entries.delete(providerId)
      if (stored.persisted) persistedChanged = true
    }
    if (persistedChanged) await persistCurrent()
  }

  async function writeEntry(
    providerId: WebSearchProviderId,
    entry: WebSearchProviderStateEntry,
    persisted: boolean
  ): Promise<void> {
    await ensureLoaded()
    const previous = entries.get(providerId)
    entries.set(providerId, { entry, persisted })
    if (persisted || previous?.persisted === true) await persistCurrent()
  }

  return {
    async get(providerId) {
      await ensureLoaded()
      await purgeExpired(Date.parse(nowIso()))
      return entries.get(providerId)?.entry
    },
    async list() {
      await ensureLoaded()
      await purgeExpired(Date.parse(nowIso()))
      return new Map([...entries].map(([providerId, stored]) => [providerId, stored.entry]))
    },
    async recordQuotaExhausted(providerId, timing) {
      const observedAt = nowIso()
      const retryAt = timing?.retryAt !== undefined && isValidIsoUtc(timing.retryAt) ? timing.retryAt : undefined
      const resetAt = timing?.resetAt !== undefined && isValidIsoUtc(timing.resetAt) ? timing.resetAt : undefined
      await writeEntry(providerId, {
        status: 'free_quota_exhausted',
        observedAt,
        ...(retryAt === undefined ? {} : { retryAt }),
        ...(resetAt === undefined ? {} : { resetAt })
      }, true)
    },
    async recordBalanceInsufficient(providerId) {
      const observedAt = nowIso()
      const until = new Date(Date.parse(observedAt) + WEB_SEARCH_BALANCE_COOLDOWN_MS).toISOString()
      await writeEntry(providerId, {
        status: 'paid_balance_insufficient',
        observedAt,
        until
      }, false)
    },
    async recordRateLimited(providerId, retryAfterMs) {
      const observedAt = nowIso()
      const provided = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
      const cooldownMs = provided
        ? Math.min(WEB_SEARCH_RATE_LIMIT_MAX_MS, Math.max(WEB_SEARCH_RATE_LIMIT_MIN_MS, Math.round(retryAfterMs)))
        : WEB_SEARCH_RATE_LIMIT_DEFAULT_MS
      const until = new Date(Date.parse(observedAt) + cooldownMs).toISOString()
      await writeEntry(providerId, {
        status: 'temporarily_unavailable',
        observedAt,
        until,
        ...(provided ? { resetAt: until } : {})
      }, false)
    },
    async recordTransientFailure(providerId) {
      const observedAt = nowIso()
      const until = new Date(Date.parse(observedAt) + WEB_SEARCH_TRANSIENT_COOLDOWN_MS).toISOString()
      await writeEntry(providerId, {
        status: 'temporarily_unavailable',
        observedAt,
        until
      }, false)
    },
    async recordCredentialUnavailable(providerId) {
      await writeEntry(providerId, {
        status: 'credential_unavailable',
        observedAt: nowIso()
      }, false)
    },
    async clear(providerId) {
      await ensureLoaded()
      const previous = entries.get(providerId)
      if (previous === undefined) return
      entries.delete(providerId)
      if (previous.persisted) await persistCurrent()
    }
  }
}
