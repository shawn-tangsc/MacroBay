import { describe, expect, it, vi } from 'vitest'

import type { DeepSeekActivationResult } from '@platform/ai/providers/deepseekActivation'
import type { WebSearchProviderId, WebSearchSettings } from '../contracts/webSearchContracts'
import { createDefaultWebSearchSettings } from '../contracts/webSearchSettings'
import { createWebSearchCredentialStore } from './WebSearchCredentialStore'
import { createWebSearchProviderStateStore } from './webSearchProviderStateStore'
import { createWebSearchService } from './WebSearchService'

const NOW = '2026-12-15T10:00:00.000Z'
const MONTHLY_RESET = '2027-01-01T00:05:00.000Z'

function settingsWith(
  overrides: WebSearchSettings['providerOverrides'],
  extra: Partial<WebSearchSettings> = {}
): WebSearchSettings {
  return { ...createDefaultWebSearchSettings(), providerOverrides: overrides, ...extra }
}

function addMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString()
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
      // fall through
    }
  }
  try {
    return new URL(url).searchParams.get('q') ?? ''
  } catch {
    return ''
  }
}

function createFetch(handler: (provider: string, keyword: string) => Response | Promise<Response>) {
  const calls: Array<{ provider: string; keyword: string; url: string; init?: RequestInit }> = []
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const provider = providerOfUrl(url)
    const keyword = keywordOfRequest(url, init)
    calls.push({ provider, keyword, url, init })
    return handler(provider, keyword)
  })
  return { fetch: impl as unknown as typeof fetch, calls, mock: impl }
}

function ok(provider: string, keyword: string): Response {
  const title = `${provider}:${keyword}`
  const url = `https://example.com/${provider}/${encodeURIComponent(keyword)}`
  const content = `${provider} content`
  switch (provider) {
    case 'tavily':
      return Response.json({ results: [{ title, url, content }] })
    case 'exa':
      return Response.json({ results: [{ title, url, text: content }] })
    case 'bocha':
      return Response.json({ code: 200, data: { webPages: { value: [{ name: title, url, summary: content }] } } })
    case 'deepseek':
      return Response.json({ results: [{ title, url, snippet: content }] })
    case 'jina':
      return Response.json({ data: [{ title, url, content }] })
    case 'searxng':
      return Response.json({ results: [{ title, url, content }] })
    default:
      return new Response('unexpected', { status: 500 })
  }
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
}) {
  const clock = options.clock ?? { now: NOW }
  const credentialStore = createWebSearchCredentialStore()
  for (const [providerId, key] of Object.entries(options.keys ?? {})) {
    await credentialStore.updateProviderSecrets(providerId as WebSearchProviderId, { apiKeys: [key] })
  }
  let document: unknown
  const stateStore = createWebSearchProviderStateStore({
    storage: {
      read: async () => document,
      write: async (next: unknown) => { document = next }
    },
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
  return { service, clock, stateStore, credentialStore, stateDocument: () => document }
}

describe('WebSearchService runtime states and recovery', () => {
  it('records rate-limit resetAt and credential failure, and recovers per their different rules', async () => {
    const clock = { now: NOW }
    let tavilyResponse: () => Response = () => fail(429, { 'Retry-After': '2' })
    const fetch = createFetch((provider) => provider === 'tavily' ? tavilyResponse() : ok(provider, 'q'))
    const harness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      clock,
      fetch: fetch.fetch
    })

    await expect(harness.service.searchKeywords({ keywords: ['q'] })).resolves.toMatchObject({ providerId: 'jina' })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['tavily', 'jina'])
    let views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'temporarily_unavailable',
      resetAt: addMs(NOW, 5_000),
      autoManaged: false
    })

    clock.now = addMs(NOW, 4_000)
    await harness.service.searchKeywords({ keywords: ['q'] })
    expect(fetch.calls.slice(2).map((call) => call.provider)).toEqual(['jina'])

    clock.now = addMs(NOW, 5_000)
    tavilyResponse = () => fail(401)
    await harness.service.searchKeywords({ keywords: ['q'] })
    expect(fetch.calls.slice(3).map((call) => call.provider)).toEqual(['tavily', 'jina'])
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'credential_unavailable',
      autoManaged: false
    })

    clock.now = addMs(NOW, 5 * 60 * 60_000)
    tavilyResponse = () => ok('tavily', 'q')
    await harness.service.searchKeywords({ keywords: ['q'] })
    expect(fetch.calls.slice(5).map((call) => call.provider)).toEqual(['jina'])
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'credential_unavailable' })
  })

  it('cools network, timeout and 5xx failures for 60s without changing quota state', async () => {
    const clock = { now: NOW }
    let mode: '503' | 'ok' = '503'
    const fetch = createFetch((provider) => provider === 'searxng' ? (mode === 'ok' ? ok(provider, 'q') : fail(503)) : ok(provider, 'q'))
    const harness = await createHarness({
      settings: settingsWith({ searxng: { enabled: true }, jina: { enabled: true } }),
      keys: { jina: 'jina-key' },
      clock,
      fetch: fetch.fetch
    })
    await harness.service.searchKeywords({ keywords: ['q'] })
    let views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'searxng')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'temporarily_unavailable',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'searxng')?.search).not.toHaveProperty('resetAt')
    expect(views.find((view) => view.id === 'searxng')?.search?.status).not.toBe('free_quota_exhausted')

    clock.now = addMs(NOW, 59_999)
    await harness.service.searchKeywords({ keywords: ['q'] })
    expect(fetch.calls.slice(2).map((call) => call.provider)).toEqual(['jina'])

    clock.now = addMs(NOW, 60_000)
    mode = 'ok'
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).resolves.toMatchObject({ providerId: 'searxng' })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'searxng')?.search).toMatchObject({ status: 'available' })

    const timeoutFetch = createFetch((provider) => {
      if (provider === 'tavily') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
      throw new TypeError('network down')
    })
    const timeoutHarness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      fetch: timeoutFetch.fetch
    })
    const timeoutError = await timeoutHarness.service.searchKeywords({ keywords: ['q'] }).catch((error) => error)
    expect(timeoutError).toMatchObject({ code: 'partial_failure' })
    expect(timeoutError.attempts).toEqual([
      { providerId: 'tavily', code: 'timeout' },
      { providerId: 'jina', code: 'network_error' }
    ])
  })

  it('auto-inserts activated DeepSeek after the free chain and never exposes or accepts its model key through web-search IPC', async () => {
    let activation: DeepSeekActivationResult = { active: true, apiKey: 'ds-model-key' }
    const fetch = createFetch((provider) => provider === 'tavily' ? fail(432) : ok(provider, 'q'))
    const harness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true } }),
      keys: { tavily: 'tavily-key' },
      fetch: fetch.fetch,
      activation: () => activation
    })

    const result = await harness.service.searchKeywords({ keywords: ['q'] })
    expect(result).toMatchObject({ providerId: 'deepseek', results: [{ title: 'deepseek:q' }] })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['tavily', 'deepseek'])
    const deepSeekCall = fetch.calls[1]
    expect(deepSeekCall?.url).toBe('https://api.deepseek.com/v1/tools/search')
    expect((deepSeekCall?.init?.headers as Record<string, string>).authorization).toBe('Bearer ds-model-key')

    const views = await harness.service.listProviderViews()
    const deepSeekView = views.find((view) => view.id === 'deepseek')
    expect(deepSeekView).toMatchObject({
      hasApiKey: false,
      apiKeyPreview: '',
      apiKeyLength: 0,
      hasBasicAuth: false,
      search: { inChain: true, position: 2, status: 'available', autoManaged: true }
    })
    expect(JSON.stringify(views)).not.toContain('ds-model-key')

    const callCount = fetch.mock.mock.calls.length
    await expect(harness.service.revealProviderApiKey('deepseek')).rejects.toMatchObject({
      code: 'provider_managed_elsewhere'
    })
    await expect(harness.service.updateProvider({ providerId: 'deepseek', enabled: true })).rejects.toMatchObject({
      code: 'provider_managed_elsewhere'
    })
    await expect(harness.service.checkProvider({ providerId: 'deepseek' })).resolves.toMatchObject({
      valid: false,
      errorCode: 'provider_managed_elsewhere'
    })
    expect(fetch.mock.mock.calls.length).toBe(callCount)
  })

  it('keeps inactive DeepSeek out of the chain and re-evaluates activation on each call', async () => {
    let activation: DeepSeekActivationResult = { active: false, reason: 'disabled' }
    const fetch = createFetch((provider) => ok(provider, 'q'))
    const harness = await createHarness({
      settings: createDefaultWebSearchSettings(),
      fetch: fetch.fetch,
      activation: () => activation
    })
    let views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'deepseek')?.search).toEqual({
      inChain: false,
      status: 'inactive',
      autoManaged: true
    })
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).rejects.toMatchObject({
      code: 'provider_not_configured'
    })
    expect(fetch.calls).toHaveLength(0)

    activation = { active: true, apiKey: 'ds-key' }
    const result = await harness.service.searchKeywords({ keywords: ['q'] })
    expect(result).toMatchObject({ providerId: 'deepseek' })
    expect(fetch.calls.map((call) => call.provider)).toEqual(['deepseek'])
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'deepseek')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'available',
      autoManaged: true
    })
  })

  it('cools DeepSeek balance failures in memory and clears them on key change or deactivation', async () => {
    const clock = { now: NOW }
    let activation: DeepSeekActivationResult = { active: true, apiKey: 'ds-key-1' }
    let mode: 'fail' | 'ok' = 'fail'
    const fetch = createFetch((provider) => mode === 'fail' ? fail(402) : ok(provider, 'q'))
    const harness = await createHarness({
      settings: createDefaultWebSearchSettings(),
      clock,
      fetch: fetch.fetch,
      activation: () => activation
    })

    await expect(harness.service.searchKeywords({ keywords: ['q'] })).rejects.toMatchObject({
      code: 'provider_quota_exhausted'
    })
    expect(fetch.calls).toHaveLength(1)
    let views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'deepseek')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'paid_balance_insufficient',
      autoManaged: true
    })
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).rejects.toMatchObject({
      code: 'provider_quota_exhausted'
    })
    expect(fetch.calls).toHaveLength(1)

    activation = { active: false, reason: 'disabled' }
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'deepseek')?.search).toMatchObject({ status: 'inactive', inChain: false })
    activation = { active: true, apiKey: 'ds-key-1' }
    mode = 'ok'
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).resolves.toMatchObject({ providerId: 'deepseek' })
    expect(fetch.calls).toHaveLength(2)

    mode = 'fail'
    activation = { active: true, apiKey: 'ds-key-2' }
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).rejects.toMatchObject({ code: 'provider_quota_exhausted' })
    expect(fetch.calls).toHaveLength(3)
    mode = 'ok'
    activation = { active: true, apiKey: 'ds-key-3' }
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).resolves.toMatchObject({ providerId: 'deepseek' })
    expect(fetch.calls).toHaveLength(4)
  })

  it('clears persisted quota state on key/address changes and successful checks, not on enabled toggles', async () => {
    const clock = { now: NOW }
    let tavilyFails = true
    let jinaCheckFails = false
    const fetch = createFetch((provider, keyword) => {
      if (provider === 'tavily') return tavilyFails ? fail(432) : ok(provider, keyword)
      if (provider === 'jina' && keyword === 'web search check' && jinaCheckFails) return fail(429, { 'Retry-After': '5' })
      return ok(provider, keyword)
    })
    const harness = await createHarness({
      settings: settingsWith({ tavily: { enabled: true }, jina: { enabled: true } }),
      keys: { tavily: 'tavily-key', jina: 'jina-key' },
      clock,
      fetch: fetch.fetch
    })

    await harness.service.searchKeywords({ keywords: ['q'] })
    let views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'free_quota_exhausted' })

    await harness.service.updateProvider({ providerId: 'tavily', enabled: false })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'disabled' })
    await harness.service.updateProvider({ providerId: 'tavily', enabled: true })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'free_quota_exhausted' })

    tavilyFails = false
    await harness.service.updateProvider({ providerId: 'tavily', apiKeys: ['new-tavily-key'] })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'available' })
    await expect(harness.service.searchKeywords({ keywords: ['q'] })).resolves.toMatchObject({ providerId: 'tavily' })

    tavilyFails = true
    await harness.service.searchKeywords({ keywords: ['q'] })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'free_quota_exhausted' })
    await harness.service.updateProvider({
      providerId: 'tavily',
      apiHostByCapability: { searchKeywords: 'https://api.tavily.com/custom' }
    })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'available' })

    await harness.service.searchKeywords({ keywords: ['q'] })
    tavilyFails = false
    expect((await harness.service.checkProvider({
      providerId: 'tavily',
      capability: 'searchKeywords',
      draft: { enabled: true }
    })).valid).toBe(true)
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'tavily')?.search).toMatchObject({ status: 'available' })

    jinaCheckFails = true
    const failedCheck = await harness.service.checkProvider({
      providerId: 'jina',
      capability: 'searchKeywords',
      draft: { enabled: true }
    })
    expect(failedCheck).toMatchObject({ valid: false, errorCode: 'provider_rate_limited' })
    views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'jina')?.search).toMatchObject({ status: 'available' })
  })

  it('projects all closed-set runtime statuses, positions, resetAt and default capability removal', async () => {
    const clock = { now: NOW }
    const harness = await createHarness({
      settings: settingsWith({
        searxng: { enabled: true },
        exa: { enabled: true },
        bocha: { enabled: true },
        tavily: { enabled: true },
        jina: { enabled: true },
        zhipu: { enabled: true }
      }),
      keys: {
        exa: 'exa-key',
        bocha: 'bocha-key',
        tavily: 'tavily-key',
        jina: 'jina-key',
        zhipu: 'zhipu-key'
      },
      fetch: createFetch((provider) => ok(provider, 'q')).fetch,
      clock,
      activation: { active: true, apiKey: 'ds-model-key' }
    })
    await harness.stateStore.recordQuotaExhausted('exa', { retryAt: MONTHLY_RESET })
    await harness.stateStore.recordBalanceInsufficient('bocha')
    await harness.stateStore.recordRateLimited('tavily', 10_000)
    await harness.stateStore.recordCredentialUnavailable('jina')

    const views = await harness.service.listProviderViews()
    expect(views.find((view) => view.id === 'searxng')?.search).toEqual({
      inChain: true,
      position: 1,
      status: 'available',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'exa')?.search).toEqual({
      inChain: true,
      position: 2,
      status: 'free_quota_exhausted',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'exa')?.search).not.toHaveProperty('resetAt')
    expect(views.find((view) => view.id === 'bocha')?.search).toEqual({
      inChain: true,
      position: 3,
      status: 'paid_balance_insufficient',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'tavily')?.search).toEqual({
      inChain: true,
      position: 4,
      status: 'temporarily_unavailable',
      resetAt: addMs(NOW, 10_000),
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'jina')?.search).toEqual({
      inChain: true,
      position: 5,
      status: 'credential_unavailable',
      autoManaged: false
    })
    expect(views.find((view) => view.id === 'deepseek')?.search).toEqual({
      inChain: true,
      position: 6,
      status: 'available',
      autoManaged: true
    })
    expect(views.find((view) => view.id === 'tavily')?.defaultForCapabilities).toEqual([])
    expect(views.find((view) => view.id === 'fetch')?.defaultForCapabilities).toEqual(['fetchUrls'])
    expect(views.find((view) => view.id === 'fetch')?.search).toBeUndefined()
    expect(views.find((view) => view.id === 'zhipu')?.search).toBeUndefined()
    expect(views.find((view) => view.id === 'zhipu')?.implemented).toBe(false)
    const serialized = JSON.stringify(views)
    for (const secret of ['exa-key', 'bocha-key', 'tavily-key', 'jina-key', 'zhipu-key', 'ds-model-key']) {
      expect(serialized).not.toContain(secret)
    }
  })
})
