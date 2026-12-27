import { describe, expect, it, vi } from 'vitest'

import type { DeepSeekActivationResult } from '@platform/ai/providers/deepseekActivation'
import type { WebSearchProviderId, WebSearchSettings } from '../contracts/webSearchContracts'
import { createDefaultWebSearchSettings } from '../contracts/webSearchSettings'
import { createWebSearchCredentialStore, type WebSearchCredentialStore } from './WebSearchCredentialStore'
import { createWebSearchProviderStateStore, type WebSearchProviderStateStore } from './webSearchProviderStateStore'
import { createWebSearchService } from './WebSearchService'

const NOW = '2026-12-15T10:00:00.000Z'
const MONTHLY_RESET = '2027-01-01T00:05:00.000Z'

function settingsWith(
  overrides: WebSearchSettings['providerOverrides'],
  extra: Partial<WebSearchSettings> = {}
): WebSearchSettings {
  return { ...createDefaultWebSearchSettings(), providerOverrides: overrides, ...extra }
}

function createMemoryStorage() {
  let document: unknown
  const storage = {
    read: async () => document,
    write: async (next: unknown) => { document = next }
  }
  return { storage, read: () => document }
}

function providerOfUrl(url: string): string {
  if (url.startsWith('https://api.tavily.com')) return 'tavily'
  if (url.startsWith('https://api.exa.ai')) return 'exa'
  if (url.startsWith('https://api.bocha.cn')) return 'bocha'
  if (url.startsWith('https://s.jina.ai')) return 'jina'
  if (url.startsWith('http://localhost:8080')) return 'searxng'
  if (url.startsWith('https://api.deepseek.com')) return 'deepseek'
  return 'unknown'
}

function keywordOfRequest(url: string, init?: RequestInit): string {
  if (typeof init?.body === 'string') {
    try {
      const parsed = JSON.parse(init.body) as { query?: unknown }
      if (typeof parsed.query === 'string') return parsed.query
    } catch {
      // fall through to query string
    }
  }
  try {
    return new URL(url).searchParams.get('q') ?? ''
  } catch {
    return ''
  }
}

function createFetch(
  handler: (provider: string, keyword: string) => Response | Promise<Response>
) {
  const calls: Array<{ provider: string; keyword: string; url: string }> = []
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const provider = providerOfUrl(url)
    const keyword = keywordOfRequest(url, init)
    calls.push({ provider, keyword, url })
    return handler(provider, keyword)
  })
  return { fetch: impl as unknown as typeof fetch, calls }
}

function ok(provider: string, keyword: string): Response {
  const title = `${provider}:${keyword}`
  const url = `https://example.com/${provider}/${encodeURIComponent(keyword)}`
  const content = `${provider} content`
  switch (provider) {
    case 'tavily':
      return Response.json({ results: [{ title, url, content, score: 0.5 }] })
    case 'exa':
      return Response.json({ results: [{ title, url, text: content, score: 0.5 }] })
    case 'bocha':
      return Response.json({ code: 200, data: { webPages: { value: [{ name: title, url, summary: content }] } } })
    case 'deepseek':
      return Response.json({ results: [{ title, url, snippet: content }] })
    case 'jina':
      return Response.json({ data: [{ title, url, content }] })
    case 'searxng':
      return Response.json({ results: [{ title, url, content, score: 1 }] })
    default:
      return new Response('unexpected provider', { status: 500 })
  }
}

function empty(provider: string): Response {
  if (provider === 'bocha') return Response.json({ code: 200, data: { webPages: { value: [] } } })
  if (provider === 'jina') return Response.json({ data: [] })
  return Response.json({ results: [] })
}

function fail(status: number, headers?: HeadersInit): Response {
  return new Response('upstream failure', { status, headers })
}

async function createHarness(options: {
  settings: WebSearchSettings
  keys?: Record<string, string>
  clock?: { now: string }
  fetch: typeof fetch
  activation?: DeepSeekActivationResult | (() => DeepSeekActivationResult)
  credentialStore?: WebSearchCredentialStore
  storage?: ReturnType<typeof createMemoryStorage>['storage']
  stateStore?: WebSearchProviderStateStore
}) {
  const clock = options.clock ?? { now: NOW }
  const credentialStore = options.credentialStore ?? createWebSearchCredentialStore()
  if (options.credentialStore === undefined) {
    for (const [providerId, key] of Object.entries(options.keys ?? {})) {
      await credentialStore.updateProviderSecrets(providerId as WebSearchProviderId, { apiKeys: [key] })
    }
  }
  const memory = options.storage === undefined ? createMemoryStorage() : undefined
  const storage = options.storage ?? memory!.storage
  const stateStore = options.stateStore ?? createWebSearchProviderStateStore({
    storage,
    now: () => clock.now
  })
  let currentSettings = options.settings
  const activation = options.activation
  const service = createWebSearchService({
    credentialStore,
    stateStore,
    getSettings: async () => currentSettings,
    updateSettings: async (next) => { currentSettings = next },
    fetch: options.fetch,
    now: () => clock.now,
    ...(activation === undefined
      ? {}
      : {
          resolveDeepSeekActivation: async () => (
            typeof activation === 'function' ? activation() : activation
          )
        })
  })
  return {
    service,
    clock,
    storage,
    stateStore,
    credentialStore,
    getSettings: () => currentSettings,
    setSettings: (next: WebSearchSettings) => { currentSettings = next }
  }
}

describe('WebSearchService search chain', () => {
  it('runs in-chain providers in fixed order and stops at the first success', async () => {
    const fetch = createFetch(() => ok('exa', 'rates'))
    const harness = await createHarness({
      settings: settingsWith({ exa: { enabled: true }, tavily: { enabled: true } }),
      keys: { exa: 'exa-key', tavily: 'tavily-key' },
      fetch: fetch.fetch
    })

    const result = await harness.service.searchKeywords({ keywords: ['rates'] })
    expect(result).toMatchObject({
      providerId: 'exa',
      capability: 'searchKeywords',
      inputs: ['rates'],
      results: [{ title: 'exa:rates' }]
    })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['exa'])
    const views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'exa')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'available',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: true,
      position: 2,
      status: 'available',
      autoManaged: false
    })
  })

  it('skips disabled, unconfigured, keyless and unimplemented providers', async () => {
    const fetch = createFetch((provider) => ok(provider, 'q'))
    const harness = await createHarness({
      settings: settingsWith({
        exa: { enabled: true },
        tavily: { enabled: false },
        bocha: { enabled: true },
        jina: { enabled: true },
        zhipu: { enabled: true }
      }),
      keys: { tavily: 'tavily-key', bocha: 'bocha-key', jina: 'jina-key', zhipu: 'zhipu-key' },
      fetch: fetch.fetch
    })

    const result = await harness.service.searchKeywords({ keywords: ['q'] })
    expect(result).toMatchObject({ providerId: 'bocha' })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['bocha'])
    const views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'exa')?.search).toEqual({
      inChain: false,
      status: 'unconfigured',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: false,
      status: 'disabled',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'zhipu')?.search).toBeUndefined()
    expect(views.find((view) => view.id === 'fetch')?.search).toBeUndefined()
  })

  it('falls back on quota exhaustion, skips until monthly reset, persists across restart and retries after reset', async () => {
    const clock = { now: NOW }
    const memory = createMemoryStorage()
    const credentialStore = createWebSearchCredentialStore()
    await credentialStore.updateProviderSecrets('tavily', { apiKeys: ['tavily-key'] })
    await credentialStore.updateProviderSecrets('jina', { apiKeys: ['jina-key'] })
    const settings = settingsWith({ tavily: { enabled: true }, jina: { enabled: true } })
    const firstFetch = createFetch((provider) => provider === 'tavily' ? fail(432) : ok(provider, 'q'))
    const first = await createHarness({
      settings,
      clock,
      fetch: firstFetch.fetch,
      credentialStore,
      storage: memory.storage
    })

    const firstResult = await first.service.searchKeywords({ keywords: ['q'] })
    expect(firstResult).toMatchObject({ providerId: 'jina' })
    expect(firstFetch.calls.map((call) => call.provider)).toEqual(['tavily', 'jina'])
    const afterFailure = await first.service.listProviderViews()
    expect(afterFailure.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'free_quota_exhausted',
      autoManaged: false
    })
    expect(afterFailure.find((view) => view.id === 'tavily')?.search).not.toHaveProperty('resetAt')

    const secondFetch = createFetch((provider) => ok(provider, 'q'))
    const second = await createHarness({
      settings,
      clock,
      fetch: secondFetch.fetch,
      credentialStore,
      storage: memory.storage
    })
    const secondResult = await second.service.searchKeywords({ keywords: ['q'] })
    expect(secondResult).toMatchObject({ providerId: 'jina' })
    expect(secondFetch.calls.map((call) => call.provider)).toEqual(['jina'])

    clock.now = MONTHLY_RESET
    const thirdFetch = createFetch((provider) => ok(provider, 'q'))
    const third = await createHarness({
      settings,
      clock,
      fetch: thirdFetch.fetch,
      credentialStore,
      storage: memory.storage
    })
    const thirdResult = await third.service.searchKeywords({ keywords: ['q'] })
    expect(thirdResult).toMatchObject({ providerId: 'tavily' })
    expect(thirdFetch.calls.map((call) => call.provider)).toEqual(['tavily'])
    const recovered = await third.service.listProviderViews()
    expect(recovered.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'available',
      autoManaged: false
    })
  })

  it('keeps monthly retryAt internal for Tavily and Exa, and resets it when the half-open retry still returns quota', async () => {
    const clock = { now: NOW }
    const fetch = createFetch((provider) => {
      if (provider === 'tavily') return fail(432)
      if (provider === 'exa') return Response.json({ tag: 'NO_MORE_CREDITS' }, { status: 402 })
      return ok(provider, 'q')
    })
    const tavilyHarness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      clock,
      fetch: fetch.fetch
    })
    const exaHarness = await createHarness({
      settings: settingsWith({ exa: { enabled: true }, bocha: { enabled: true } }),
      keys: { exa: 'exa-key', bocha: 'bocha-key' },
      clock,
      fetch: fetch.fetch
    })

    await tavilyHarness.service.searchKeywords({ keywords: ['q'] })
    await exaHarness.service.searchKeywords({ keywords: ['q'] })
    let tavilyView = (await tavilyHarness.service.listProviderViews()).find((view) => view.id === 'tavily')?.search
    let exaView = (await exaHarness.service.listProviderViews()).find((view) => view.id === 'exa')?.search
    expect(tavilyView).toEqual({ inChain: true, position: 1, status: 'free_quota_exhausted', autoManaged: false })
    expect(exaView).toEqual({ inChain: true, position: 1, status: 'free_quota_exhausted', autoManaged: false })
    expect(tavilyView).not.toHaveProperty('resetAt')
    expect(exaView).not.toHaveProperty('resetAt')

    clock.now = MONTHLY_RESET
    const retryStart = fetch.calls.length
    await tavilyHarness.service.searchKeywords({ keywords: ['q'] })
    await exaHarness.service.searchKeywords({ keywords: ['q'] })
    expect(fetch.calls.slice(retryStart).map((call) => call.provider)).toEqual(['tavily', 'jina', 'exa', 'bocha'])
    tavilyView = (await tavilyHarness.service.listProviderViews()).find((view) => view.id === 'tavily')?.search
    exaView = (await exaHarness.service.listProviderViews()).find((view) => view.id === 'exa')?.search
    expect(tavilyView).not.toHaveProperty('resetAt')
    expect(exaView).not.toHaveProperty('resetAt')

    clock.now = '2027-01-02T00:00:00.000Z'
    const beforeNextRetry = fetch.calls.length
    await tavilyHarness.service.searchKeywords({ keywords: ['q'] })
    await exaHarness.service.searchKeywords({ keywords: ['q'] })
    expect(fetch.calls.slice(beforeNextRetry).map((call) => call.provider)).toEqual(['jina', 'bocha'])
  })

  it('exposes a provider-given resetAt in the view while internal retryAt stays hidden', async () => {
    const harness = await createHarness({
      settings: settingsWith({ exa: { enabled: true } }),
      keys: { exa: 'exa-key' },
      fetch: createFetch(() => ok('exa', 'q')).fetch
    })
    await harness.stateStore.recordQuotaExhausted('exa', {
      retryAt: '2027-01-01T00:05:00.000Z',
      resetAt: '2027-02-01T00:00:00.000Z'
    })
    const view = (await harness.service.listProviderViews()).find((item) => item.id === 'exa')?.search
    expect(view).toEqual({
      inChain: true,
      position: 1,
      status: 'free_quota_exhausted',
      resetAt: '2027-02-01T00:00:00.000Z',
      autoManaged: false
    })
  })

  it('keeps an explicit providerId on a single provider without falling back', async () => {
    const fetch = createFetch((provider) => provider === 'tavily' ? fail(432) : ok(provider, 'q'))
    const harness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      fetch: fetch.fetch
    })

    await expect(
      harness.service.searchKeywords({ providerId: 'tavily', keywords: ['q'] })
    ).rejects.toMatchObject({ code: 'provider_quota_exhausted' })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['tavily'])
  })

  it('does not switch providers for an empty successful result', async () => {
    const fetch = createFetch((provider) => provider === 'tavily' ? empty(provider) : ok(provider, 'q'))
    const harness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      fetch: fetch.fetch
    })

    const result = await harness.service.searchKeywords({ keywords: ['q'] })
    expect(result).toMatchObject({ providerId: 'tavily', results: [] })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['tavily'])
    const views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'available' })
  })

  it('does not switch when any keyword in a batch succeeds, and returns partial failure', async () => {
    const fetch = createFetch((provider, keyword) => {
      if (provider === 'exa' && keyword === 'beta') throw new TypeError('network down')
      return ok(provider, keyword)
    })
    const harness = await createHarness({
      settings: settingsWith({ exa: { enabled: true }, bocha: { enabled: true } }),
      keys: { exa: 'exa-key', bocha: 'bocha-key' },
      fetch: fetch.fetch
    })

    const result = await harness.service.searchKeywords({ keywords: ['alpha', 'beta'] })
    expect(result).toMatchObject({
      providerId: 'exa',
      results: [{ title: 'exa:alpha' }],
      status: [{ phase: 'partial_failure', countBefore: 2, countAfter: 1 }]
    })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['exa', 'exa'])
    const views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'exa')?.search).toMatchObject({ status: 'available' })
  })

  it('switches the whole batch to the next provider when every keyword fails, without mixing results', async () => {
    const fetch = createFetch((provider, keyword) => {
      if (provider === 'exa') throw new TypeError('network down')
      return ok(provider, keyword)
    })
    const harness = await createHarness({
      settings: settingsWith({ exa: { enabled: true }, bocha: { enabled: true } }),
      keys: { exa: 'exa-key', bocha: 'bocha-key' },
      fetch: fetch.fetch
    })

    const result = await harness.service.searchKeywords({ keywords: ['alpha', 'beta'] })
    expect(result.providerId).toBe('bocha')
    expect(result.results.map((item) => item.title)).toEqual(['bocha:alpha', 'bocha:beta'])
    expect(fetch.calls.map((call) => call.provider)).toEqual(['exa', 'exa', 'bocha', 'bocha'])
    const views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'exa')?.search).toMatchObject({
      status: 'temporarily_unavailable',
      inChain: true
    })
    expect(views.find((view) => view.id === 'bocha')?.search).toMatchObject({ status: 'available' })
  })

  it('distinguishes quota exhaustion, unauthorized and mixed final chain failures', async () => {
    const quotaFetch = createFetch((provider) => {
      if (provider === 'exa') return Response.json({ tag: 'API_KEY_BUDGET_EXCEEDED' }, { status: 402 })
      return fail(432)
    })
    const quotaHarness = await createHarness({
      settings: settingsWith({ exa: { enabled: true }, tavily: { enabled: true } }),
      keys: { exa: 'exa-key', tavily: 'tavily-key' },
      fetch: quotaFetch.fetch
    })
    const quotaError = await quotaHarness.service.searchKeywords({ keywords: ['q'] }).catch((error) => error)
    expect(quotaError).toMatchObject({ code: 'provider_quota_exhausted' })
    expect(quotaError.attempts).toEqual([
      { providerId: 'exa', code: 'provider_balance_insufficient' },
      { providerId: 'tavily', code: 'provider_quota_exhausted' }
    ])
    expect(quotaFetch.calls.map((call) => call.provider)).toEqual(['exa', 'tavily'])
    const quotaViews = await quotaHarness.service.listProviderViews()
    expect(quotaViews.find((view) => view.id === 'exa')?.search).toMatchObject({ status: 'paid_balance_insufficient' })
    expect(quotaViews.find((view) => view.id === 'tavily')?.search).toMatchObject({
      status: 'free_quota_exhausted'
    })
    expect(quotaViews.find((view) => view.id === 'tavily')?.search).not.toHaveProperty('resetAt')

    const unauthorizedFetch = createFetch(() => fail(401))
    const unauthorizedHarness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      fetch: unauthorizedFetch.fetch
    })
    const unauthorizedError = await unauthorizedHarness.service.searchKeywords({ keywords: ['q'] }).catch((error) => error)
    expect(unauthorizedError).toMatchObject({ code: 'provider_unauthorized' })
    expect(unauthorizedError.attempts).toEqual([
      { providerId: 'tavily', code: 'provider_unauthorized' },
      { providerId: 'jina', code: 'provider_unauthorized' }
    ])

    const mixedFetch = createFetch((provider) => {
      if (provider === 'tavily') return fail(400)
      throw new TypeError('network down')
    })
    const mixedHarness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      fetch: mixedFetch.fetch
    })
    const mixedError = await mixedHarness.service.searchKeywords({ keywords: ['q'] }).catch((error) => error)
    expect(mixedError).toMatchObject({ code: 'partial_failure' })
    expect(mixedError.attempts).toEqual([
      { providerId: 'tavily', code: 'provider_http_error' },
      { providerId: 'jina', code: 'network_error' }
    ])
    expect(mixedFetch.calls.map((call) => call.provider)).toEqual(['tavily', 'jina'])
    const mixedViews = await mixedHarness.service.listProviderViews()
    expect(mixedViews.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'available' })
    expect(mixedViews.find((view) => view.id === 'jina')?.search).toMatchObject({ status: 'temporarily_unavailable' })
  })

  it('rejects with provider_not_configured when the chain is empty and invalid_input for empty keywords', async () => {
    const fetch = createFetch(() => ok('tavily', 'q'))
    const harness = await createHarness({
      settings: createDefaultWebSearchSettings(),
      fetch: fetch.fetch
    })
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).rejects.toMatchObject({
      code: 'provider_not_configured'
    })
    await expect(harness.service.searchKeywords({ keywords: [' '] })).rejects.toMatchObject({
      code: 'invalid_input'
    })
    expect(fetch.calls).toHaveLength(0)
  })
})
