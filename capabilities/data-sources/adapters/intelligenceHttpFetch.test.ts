import { describe, expect, it, vi } from 'vitest'

import { httpRequest } from '@platform/jobs/transport/httpClient'

import {
  IntelligenceSourceFetchError,
  applySourceCredential,
  createIntelligenceFetchText,
  executeIntelligenceFetchTarget
} from './intelligenceHttpFetch'
import type { HttpClientResponse } from '@platform/jobs/transport/httpClient'
import type { IntelligenceSourceProfile } from '@capabilities/data-sources'
import type { SourceProfileStore } from '../application/sourceProfileStore'

// The application injects the platform's proxy-aware fetch at startup. Tests never reach the
// network, so a stub stands in for it — the point is that the module boundary stays real and no
// silent fallback to the global fetch can creep back in.
vi.mock('@platform/network/platformFetch', () => ({
  getPlatformFetch: () => (async () => new Response('', { status: 200 })) as unknown as typeof fetch
}))

vi.mock('@platform/jobs/transport/httpClient', async () => {
  const actual = await vi.importActual<typeof import('@platform/jobs/transport/httpClient')>('@platform/jobs/transport/httpClient')
  return {
    ...actual,
    httpRequest: vi.fn()
  }
})

const mockedHttpRequest = vi.mocked(httpRequest)
const emptyCatalog = { get: () => undefined, list: () => [] }

/** 平台 http 客户端回的是四个字段，缺一个就编译不过——测试照真实签名造。 */
function response(bodyText: string, status = 200): HttpClientResponse {
  return { bodyText, byteSize: Buffer.byteLength(bodyText, 'utf8'), headers: {}, status }
}

/** 这一处只用到 `resolveProfile`，但 store 是四条方法的契约：照真实签名补齐，别把类型放宽。 */
function profileStore(profile: Readonly<Record<string, unknown>>): SourceProfileStore {
  const resolved = profile as unknown as IntelligenceSourceProfile
  return {
    getProfile: async () => resolved,
    listProfiles: async () => [resolved],
    resolveProfile: async () => resolved,
    saveProfile: async () => resolved
  }
}

describe('createIntelligenceFetchText', () => {
  it('uses the platform http client and rejects empty bodies', async () => {
    mockedHttpRequest.mockResolvedValueOnce(response('<rss></rss>', 200))

    const fetchText = createIntelligenceFetchText({
      catalog: emptyCatalog,
      profileStore: profileStore(({
          profileId: 'profile-1',
          sourceId: 'coindesk-rss',
          enabled: true,
          collectionPreset: 'balanced',
          scopePolicy: 'watchlist-priority',
          rawArchiveEnabled: false,
          retentionMode: 'balanced',
          autoReplayAfterParserUpgrade: false,
          updatedAt: '2026-07-05T10:00:00.000Z'
        }))
    })

    await expect(fetchText('https://example.com/feed.xml', 'coindesk-rss')).resolves.toBe('<rss></rss>')
    expect(mockedHttpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://example.com/feed.xml',
        method: 'GET',
        timeoutMs: 30_000
      }),
      expect.objectContaining({
        retryPolicy: expect.objectContaining({ maxAttempts: 3 })
      })
    )
  })

  it('declares a contact in the default user agent', async () => {
    mockedHttpRequest.mockResolvedValueOnce(response('ok', 200))
    const fetchText = createIntelligenceFetchText({
      catalog: emptyCatalog,
      profileStore: profileStore(({
          profileId: 'profile-1',
          sourceId: 'coindesk-rss',
          enabled: true,
          collectionPreset: 'balanced',
          scopePolicy: 'watchlist-priority',
          rawArchiveEnabled: false,
          retentionMode: 'balanced',
          autoReplayAfterParserUpgrade: false,
          updatedAt: '2026-07-05T10:00:00.000Z'
        }))
    })

    await fetchText('https://example.com/feed.xml', 'coindesk-rss')
    const request = mockedHttpRequest.mock.calls.at(-1)?.[0]
    expect(request?.headers?.['User-Agent']).toMatch(/\+https?:\/\//)
  })

  it('throws when the provider returns an error status', async () => {
    mockedHttpRequest.mockResolvedValueOnce(response('unavailable', 503))

    const fetchText = createIntelligenceFetchText({
      catalog: emptyCatalog,
      profileStore: profileStore(({
          profileId: 'profile-1',
          sourceId: 'coindesk-rss',
          enabled: true,
          collectionPreset: 'balanced',
          scopePolicy: 'watchlist-priority',
          rawArchiveEnabled: false,
          retentionMode: 'balanced',
          autoReplayAfterParserUpgrade: false,
          updatedAt: '2026-07-05T10:00:00.000Z'
        }))
    })

    await expect(fetchText('https://example.com/feed.xml', 'coindesk-rss')).rejects.toThrow('HTTP 503')
  })

  it('keeps the reader-facing message and carries who blocked the request alongside it', async () => {
    // 2026-11-26 CFTC 每轮都是 `HTTP 403`，可同一地址、同一条代理通道用 curl/node 打都是 200。
    // 可见那句必须保持原样（设置页直接显示它），但状态码、实际 URL、应答头与首段正文要带得出来，
    // 否则下一轮还是只能猜「是源坏了还是代理拦的」。
    mockedHttpRequest.mockResolvedValueOnce({
      ...response('<html><body><h1>Access Denied</h1><p>Reference #18.abc</p></body></html>', 403),
      headers: { server: 'cloudflare', 'cf-ray': '8d1f2c-AMS', 'content-type': 'text/html' }
    })

    const fetchText = createIntelligenceFetchText({ catalog: emptyCatalog,
      profileStore: profileStore(({ profileId: 'p' })) })

    const error = await fetchText('https://www.cftc.gov/RSS/RSSGP/rssgp.xml', 'cftc-rss').catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(IntelligenceSourceFetchError)
    const failure = error as IntelligenceSourceFetchError
    // 读者可见的那句一个字没变。
    expect(failure.message).toBe('HTTP 403 while fetching cftc-rss.')
    // 排障需要的那几样都在，且正文去掉了 HTML 标签。
    expect(failure.diagnostic).toContain('status=403')
    expect(failure.diagnostic).toContain('url=https://www.cftc.gov/RSS/RSSGP/rssgp.xml')
    expect(failure.diagnostic).toContain('server=cloudflare')
    expect(failure.diagnostic).toContain('cf-ray=8d1f2c-AMS')
    expect(failure.diagnostic).toContain('body="Access Denied Reference #18.abc"')
    expect(failure.diagnostic).not.toContain('<h1>')
  })
})

describe('applySourceCredential', () => {
  it('appends api_key for fred-rates-liquidity', () => {
    const applied = applySourceCredential({
      sourceId: 'fred-rates-liquidity',
      apiKey: 'fred-key',
      url: 'https://api.stlouisfed.org/fred/series/observations?series_id=DGS2&file_type=json'
    })
    expect(applied.url).toContain('api_key=fred-key')
  })

  it('appends UserID for bea-economic-series', () => {
    const applied = applySourceCredential({
      sourceId: 'bea-economic-series',
      apiKey: 'bea-user',
      url: 'https://apps.bea.gov/api/data/?method=GetData'
    })
    expect(applied.url).toContain('UserID=bea-user')
  })

  it('injects registrationkey into BLS POST body when configured', () => {
    const applied = applySourceCredential({
      sourceId: 'bls-economic-series',
      apiKey: 'bls-key',
      url: 'https://api.bls.gov/publicAPI/v2/timeseries/data/',
      method: 'POST',
      body: JSON.stringify({ seriesid: ['CUSR0000SA0'] })
    })
    expect(JSON.parse(applied.body ?? '{}')).toMatchObject({
      seriesid: ['CUSR0000SA0'],
      registrationkey: 'bls-key'
    })
  })

  it('does not use legacy fred credential handling', () => {
    const applied = applySourceCredential({
      sourceId: 'fred',
      apiKey: 'legacy-key',
      url: 'https://api.stlouisfed.org/fred/series/observations?series_id=DGS2'
    })
    expect(applied.url).not.toContain('api_key=legacy-key')
  })
})

describe('executeIntelligenceFetchTarget', () => {
  it('executes POST macro targets with JSON body', async () => {
    mockedHttpRequest.mockResolvedValueOnce(response('{"Results":{}}', 200))

    await executeIntelligenceFetchTarget(
      {
        url: 'https://api.bls.gov/publicAPI/v2/timeseries/data/',
        method: 'POST',
        body: JSON.stringify({ seriesid: ['CUSR0000SA0'] }),
        headers: { 'Content-Type': 'application/json' }
      },
      'bls-economic-series',
      {
        catalog: emptyCatalog,
        profileStore: profileStore(({
            profileId: 'profile-1',
            sourceId: 'bls-economic-series',
            enabled: true,
            collectionPreset: 'balanced',
            scopePolicy: 'all',
            rawArchiveEnabled: true,
            retentionMode: 'balanced',
            autoReplayAfterParserUpgrade: true,
            updatedAt: '2026-07-05T10:00:00.000Z'
          }))
      }
    )

    expect(mockedHttpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('CUSR0000SA0')
      }),
      expect.any(Object)
    )
  })

  it('injects the BlockBeats api-key header (never in URL/logs), disables in-round retries, and redacts api-key', async () => {
    mockedHttpRequest.mockResolvedValueOnce(response('{"status":0,"data":[]}', 200))
    const catalog = {
      get: (id: string) => id === 'blockbeats-newsflash'
        ? ({ sourceId: 'blockbeats-newsflash', authMode: 'api-key', adapterConfig: {} } as never)
        : undefined,
      list: () => []
    }
    await executeIntelligenceFetchTarget(
      { url: 'https://api-pro.theblockbeats.info/v1/newsflash?page=1&size=50&lang=cn', method: 'GET' },
      'blockbeats-newsflash',
      {
        catalog,
        profileStore: profileStore(({
          profileId: 'blockbeats-newsflash-profile', sourceId: 'blockbeats-newsflash', enabled: true,
          credentialRef: 'blockbeats-newsflash-credentials'
        })),
        credentialStore: { getByRef: async () => ({ apiKey: 'bb-secret' }) } as never
      }
    )
    const request = mockedHttpRequest.mock.calls.at(-1)?.[0]
    const options = mockedHttpRequest.mock.calls.at(-1)?.[1] as { retryPolicy?: { maxAttempts?: number }; redactHeaders?: string[] }
    expect(request?.headers?.['api-key']).toBe('bb-secret')
    expect(request?.url).not.toContain('bb-secret')
    expect(options.retryPolicy?.maxAttempts).toBe(1)
    expect(options.redactHeaders).toContain('api-key')
  })
})
