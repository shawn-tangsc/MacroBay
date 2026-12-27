import { intelligenceHttpRequest } from './intelligenceHttpClient'
import type { MetricFetchTarget } from './resolveMetricFetchTargets'

import type { SourceCatalogReader } from '../application/sourceRegistryPorts'
import { sourceSupportsCredentials } from '../schema/intelligenceSource'
import type { SourceProfileStore } from '../application/sourceProfileStore'
import type { IntelligenceCredentialStore } from '../store/intelligenceCredentialStore'

export const INTELLIGENCE_DEFAULT_USER_AGENT = 'MacroBay/1.0 (intelligence-collector; +https://macrobay.app)'

/**
 * 抓取失败时带着「是谁拦的」：`message` 是读者可见的那句（保持原样），`diagnostic` 只进作业日志。
 *
 * 把两者分开，是因为设置页的「最近一次运行」直接显示 `message`——往里塞应答头就等于把内部术语
 * 摆到读者面前；而排障又确实需要状态码、应答头与首段正文。
 */
export class IntelligenceSourceFetchError extends Error {
  readonly diagnostic: string

  constructor(message: string, diagnostic: string) {
    super(message)
    this.name = 'IntelligenceSourceFetchError'
    this.diagnostic = diagnostic
  }
}

const FAILURE_SNIPPET_CHARS = 160

/** 一行写完：状态码 + 实际请求的 URL + 有辨识度的应答头 + 首段正文（去标签、截断）。 */
function describeFailedResponse(input: {
  url: string
  status: number
  headers?: Record<string, string>
  bodyText: string
}): string {
  const header = (name: string) => input.headers?.[name] ?? input.headers?.[name.toLowerCase()]
  const parts = [`status=${input.status}`, `url=${input.url}`]
  for (const name of ['server', 'cf-ray', 'x-cache', 'content-type']) {
    const value = header(name)
    if (value) parts.push(`${name}=${value}`)
  }
  const snippet = input.bodyText
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FAILURE_SNIPPET_CHARS)
  if (snippet) parts.push(`body="${snippet}"`)
  return parts.join(' ')
}

export function createIntelligenceFetchText(deps: {
  profileStore: SourceProfileStore
  credentialStore?: IntelligenceCredentialStore
  catalog: SourceCatalogReader
}): (url: string, sourceId: string) => Promise<string> {
  return async (url, sourceId) => {
    return executeIntelligenceFetchTarget(
      { url, method: 'GET' },
      sourceId,
      deps
    )
  }
}

export async function executeIntelligenceFetchTarget(
  target: MetricFetchTarget,
  sourceId: string,
  deps: {
    profileStore: SourceProfileStore
    credentialStore?: IntelligenceCredentialStore
    catalog: SourceCatalogReader
  }
): Promise<string> {
  const definition = deps.catalog.get(sourceId)
  const headers: Record<string, string> = {
    Accept: '*/*',
    'User-Agent': INTELLIGENCE_DEFAULT_USER_AGENT,
    ...target.headers
  }

  let requestUrl = target.url
  let requestBody = target.body
  const method = target.method ?? 'GET'

  if (definition && sourceSupportsCredentials(definition.authMode) && deps.credentialStore) {
    const profile = await deps.profileStore.resolveProfile(sourceId)
    if (profile.credentialRef) {
      const credential = await deps.credentialStore.getByRef(profile.credentialRef)
      if (credential?.apiKey) {
        const applied = applySourceCredential({
          sourceId,
          apiKey: credential.apiKey,
          url: requestUrl,
          body: requestBody,
          method
        })
        requestUrl = applied.url
        requestBody = applied.body
        if (sourceId === 'github-releases') {
          headers.Authorization = `Bearer ${credential.apiKey}`
        }
        // BlockBeats 律动快讯：api-key 走请求头（不放 URL、不落日志）；请求/响应日志统一脱敏。
        if (sourceId === 'blockbeats-newsflash') {
          headers['api-key'] = credential.apiKey
        }
      }
    }
  }

  const response = await intelligenceHttpRequest(
    {
      url: requestUrl,
      method,
      headers,
      body: requestBody,
      timeoutMs: 30_000
    },
    {
      retryPolicy: {
        // 单轮只发 1 次请求；BlockBeats 429/5xx/超时不密集重试，下一轮调度自然重试。
        maxAttempts: sourceId === 'blockbeats-newsflash' ? 1 : 3,
        retryableStatuses: [408, 429, 500, 502, 503, 504]
      },
      redactHeaders: ['authorization', 'x-api-key', 'api-key']
    }
  )

  if (response.status >= 400) {
    // 读者可见的摘要保持原样（设置页「最近一次运行」直接显示它），拦在哪一层的信息单独带着走：
    // 2026-11-26 CFTC 每一轮都是 `HTTP 403`，而同一地址、同一条代理通道用 curl/node 打都是 200，
    // 只有 App 里那一跳失败——不把状态码、应答头与首段正文写下来，谁都只能猜是源坏了还是代理拦的。
    throw new IntelligenceSourceFetchError(
      `HTTP ${response.status} while fetching ${sourceId}.`,
      describeFailedResponse({ url: requestUrl, status: response.status, headers: response.headers, bodyText: response.bodyText })
    )
  }

  if (!response.bodyText.trim()) {
    throw new Error(`Empty response body while fetching ${sourceId}.`)
  }

  return response.bodyText
}

export function applySourceCredential(input: {
  sourceId: string
  apiKey: string
  url: string
  body?: string
  method?: 'GET' | 'POST'
}): { url: string; body?: string } {
  const apiKey = input.apiKey.trim()
  if (!apiKey) return { url: input.url, body: input.body }

  if (input.sourceId === 'fred-rates-liquidity') {
    const parsed = new URL(input.url)
    parsed.searchParams.set('api_key', apiKey)
    return { url: parsed.toString(), body: input.body }
  }

  if (input.sourceId === 'bea-economic-series') {
    const parsed = new URL(input.url)
    parsed.searchParams.set('UserID', apiKey)
    return { url: parsed.toString(), body: input.body }
  }

  if (input.sourceId === 'bls-economic-series' && input.method === 'POST' && input.body) {
    try {
      const payload = JSON.parse(input.body) as Record<string, unknown>
      return {
        url: input.url,
        body: JSON.stringify({ ...payload, registrationkey: apiKey })
      }
    } catch {
      return { url: input.url, body: input.body }
    }
  }

  if (input.sourceId === 'cryptopanic') {
    const parsed = new URL(input.url)
    parsed.searchParams.set('auth_token', apiKey)
    return { url: parsed.toString(), body: input.body }
  }

  if (input.sourceId === 'coinmarketcal') {
    const parsed = new URL(input.url)
    parsed.searchParams.set('access_token', apiKey)
    return { url: parsed.toString(), body: input.body }
  }

  return { url: input.url, body: input.body }
}
