import { describe, expect, it } from 'vitest'

import {
  createWebSearchProviderStateStore,
  type WebSearchProviderStateDocument,
  type WebSearchProviderStateStore
} from './webSearchProviderStateStore'

function createMemoryStorage(initial?: unknown) {
  let document: unknown = initial
  const writes: WebSearchProviderStateDocument[] = []
  return {
    storage: {
      read: async () => document,
      write: async (next: WebSearchProviderStateDocument) => {
        writes.push(next)
        document = next
      }
    },
    writes
  }
}

function addMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString()
}

const NOW = '2026-12-27T10:00:00.000Z'

describe('web search provider state store', () => {
  it('persists only free-quota exhaustion with internal retryAt and provider-given resetAt separated', async () => {
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({
      storage: memory.storage,
      now: () => NOW
    })

    await store.recordQuotaExhausted('tavily', {
      retryAt: '2027-01-01T00:05:00.000Z',
      resetAt: '2027-02-01T00:00:00.000Z'
    })

    expect(memory.writes).toEqual([{
      version: 1,
      providers: {
        tavily: {
          status: 'free_quota_exhausted',
          observedAt: NOW,
          retryAt: '2027-01-01T00:05:00.000Z',
          resetAt: '2027-02-01T00:00:00.000Z'
        }
      }
    }])
    const serialized = JSON.stringify(memory.writes)
    expect(serialized).not.toMatch(/apiKey|secret|token|query/i)
  })

  it('reads a persisted quota state after a restart', async () => {
    const memory = createMemoryStorage()
    const first = createWebSearchProviderStateStore({ storage: memory.storage, now: () => NOW })
    await first.recordQuotaExhausted('tavily', {
      retryAt: '2027-01-01T00:05:00.000Z',
      resetAt: '2027-02-01T00:00:00.000Z'
    })

    const second = createWebSearchProviderStateStore({
      storage: memory.storage,
      now: () => '2026-12-28T10:00:00.000Z'
    })
    await expect(second.get('tavily')).resolves.toEqual({
      status: 'free_quota_exhausted',
      observedAt: NOW,
      retryAt: '2027-01-01T00:05:00.000Z',
      resetAt: '2027-02-01T00:00:00.000Z'
    })
  })

  it('prunes an expired internal retryAt so the next search can half-open retry it', async () => {
    let now = NOW
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => now })
    await store.recordQuotaExhausted('exa', { retryAt: '2027-01-01T00:05:00.000Z' })
    now = '2026-12-31T23:59:59.000Z'
    await expect(store.get('exa')).resolves.toEqual({
      status: 'free_quota_exhausted',
      observedAt: NOW,
      retryAt: '2027-01-01T00:05:00.000Z'
    })
    await expect(store.get('exa')).resolves.not.toHaveProperty('resetAt')

    now = '2027-01-01T00:05:00.000Z'
    await expect(store.get('exa')).resolves.toBeUndefined()
    expect(memory.writes.at(-1)).toEqual({ version: 1, providers: {} })
  })

  it('prunes an expired provider-given resetAt as well', async () => {
    let now = NOW
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => now })
    await store.recordQuotaExhausted('exa', { resetAt: '2027-02-01T00:00:00.000Z' })
    now = '2027-02-01T00:00:00.000Z'
    await expect(store.get('exa')).resolves.toBeUndefined()
  })

  it('keeps a quota state without resetAt indefinitely', async () => {
    let now = NOW
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => now })
    await store.recordQuotaExhausted('bocha')
    now = '2030-01-01T00:00:00.000Z'
    await expect(store.get('bocha')).resolves.toEqual({
      status: 'free_quota_exhausted',
      observedAt: NOW
    })
  })

  it('cools paid balance failures in memory for 30 minutes without persisting them', async () => {
    let now = NOW
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => now })
    await store.recordBalanceInsufficient('tavily')
    expect(memory.writes).toHaveLength(0)

    now = addMs(NOW, 30 * 60_000 - 1)
    await expect(store.get('tavily')).resolves.toMatchObject({
      status: 'paid_balance_insufficient',
      until: addMs(NOW, 30 * 60_000)
    })
    now = addMs(NOW, 30 * 60_000)
    await expect(store.get('tavily')).resolves.toBeUndefined()
  })

  it('clamps rate-limit cooldowns to 5s..300s with a 60s default and keeps provider resetAt when given', async () => {
    let now = NOW
    const store = createWebSearchProviderStateStore({ now: () => now })

    await store.recordRateLimited('tavily')
    expect(await store.get('tavily')).toMatchObject({
      status: 'temporarily_unavailable',
      until: addMs(NOW, 60_000)
    })
    expect(await store.get('tavily')).not.toHaveProperty('resetAt')

    await store.recordRateLimited('exa', 1_000)
    expect(await store.get('exa')).toMatchObject({
      status: 'temporarily_unavailable',
      until: addMs(NOW, 5_000),
      resetAt: addMs(NOW, 5_000)
    })
    await store.recordRateLimited('bocha', 900_000)
    expect(await store.get('bocha')).toMatchObject({
      status: 'temporarily_unavailable',
      until: addMs(NOW, 300_000),
      resetAt: addMs(NOW, 300_000)
    })
    await store.recordRateLimited('jina', 7_000)
    now = addMs(NOW, 7_000)
    await expect(store.get('jina')).resolves.toBeUndefined()
  })

  it('cools network/timeout/service failures in memory for 60s', async () => {
    let now = NOW
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => now })
    await store.recordTransientFailure('searxng')
    expect(memory.writes).toHaveLength(0)
    await expect(store.get('searxng')).resolves.toEqual({
      status: 'temporarily_unavailable',
      observedAt: NOW,
      until: addMs(NOW, 60_000)
    })
    now = addMs(NOW, 60_000)
    await expect(store.get('searxng')).resolves.toBeUndefined()
  })

  it('keeps credential failures in memory until explicitly cleared', async () => {
    let now = NOW
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => now })
    await store.recordCredentialUnavailable('jina')
    now = '2030-01-01T00:00:00.000Z'
    await expect(store.get('jina')).resolves.toEqual({
      status: 'credential_unavailable',
      observedAt: NOW
    })
    await store.clear('jina')
    await expect(store.get('jina')).resolves.toBeUndefined()
    expect(memory.writes).toHaveLength(0)
  })

  it('clears persisted quota state and removes it from the file', async () => {
    const memory = createMemoryStorage()
    const store = createWebSearchProviderStateStore({ storage: memory.storage, now: () => NOW })
    await store.recordQuotaExhausted('tavily')
    await store.recordQuotaExhausted('exa')
    await store.clear('tavily')
    expect(memory.writes.at(-1)).toEqual({
      version: 1,
      providers: {
        exa: { status: 'free_quota_exhausted', observedAt: NOW }
      }
    })
    await store.clear('exa')
    expect(memory.writes.at(-1)).toEqual({ version: 1, providers: {} })
  })

  it('ignores future versions, malformed records and unknown fields', async () => {
    const future = createMemoryStorage({
      version: 2,
      providers: { tavily: { status: 'free_quota_exhausted', observedAt: NOW } }
    })
    const futureStore = createWebSearchProviderStateStore({ storage: future.storage, now: () => NOW })
    await expect(futureStore.get('tavily')).resolves.toBeUndefined()

    const mixed = createMemoryStorage({
      version: 1,
      providers: {
        tavily: { status: 'free_quota_exhausted', observedAt: 'bad-date' },
        exa: { status: 'free_quota_exhausted', observedAt: NOW, apiKey: 'raw-secret', retryAt: 'not-iso' },
        bocha: { status: 'free_quota_exhausted', observedAt: NOW, extra: 'ignored' },
        deepseek: { status: 'free_quota_exhausted', observedAt: NOW, resetAt: 'not-iso' },
        jina: { status: 'credential_unavailable', observedAt: NOW }
      }
    })
    const mixedStore = createWebSearchProviderStateStore({ storage: mixed.storage, now: () => NOW })
    await expect(mixedStore.list()).resolves.toEqual(new Map([
      ['bocha', { status: 'free_quota_exhausted', observedAt: NOW }]
    ]))
  })

  it('updates memory before an async write settles and reports write failures without rejecting', async () => {
    let releaseWrite: (() => void) | undefined
    let signalWriteStarted: (() => void) | undefined
    const writeStarted = new Promise<void>((resolve) => { signalWriteStarted = resolve })
    const storage = {
      read: async () => undefined,
      write: async () => {
        signalWriteStarted?.()
        await new Promise<void>((resolve) => { releaseWrite = resolve })
      }
    }
    const store = createWebSearchProviderStateStore({ storage, now: () => NOW })
    const pending = store.recordQuotaExhausted('tavily')
    await writeStarted
    await expect(store.list()).resolves.toEqual(new Map([
      ['tavily', { status: 'free_quota_exhausted', observedAt: NOW }]
    ]))
    releaseWrite?.()
    await pending
  })

  it('does not throw when the state file is unreadable or unwritable, and reports write errors', async () => {
    const errors: unknown[] = []
    const store: WebSearchProviderStateStore = createWebSearchProviderStateStore({
      storage: {
        read: async () => { throw new Error('read failed') },
        write: async () => { throw new Error('write failed') }
      },
      now: () => NOW,
      onPersistError: (error) => { errors.push(error) }
    })
    await expect(store.list()).resolves.toEqual(new Map())
    await expect(store.recordQuotaExhausted('tavily')).resolves.toBeUndefined()
    await expect(store.get('tavily')).resolves.toMatchObject({ status: 'free_quota_exhausted' })
    expect(errors).toHaveLength(1)
  })
})
