export const capitalConditionsTransportPolicy = Object.freeze({
  stablecoinEndpoint: 'https://stablecoins.llama.fi/stablecoins',
  stablecoinHistoryEndpoint: 'https://stablecoins.llama.fi/stablecoincharts/all',
  maximumResponseBytes: 1_024 * 1_024,
  stablecoinHistoryMaximumResponseBytes: 2 * 1024 * 1024,
  requestInit: Object.freeze({
    method: 'GET',
    redirect: 'manual' as const,
    /**
     * **两层缓存各关一层**（2026-12-02）。
     *
     * - `cache: 'no-store'` 关掉的是 **Chromium 本地 HTTP 缓存**（`net.fetch` 走 Chromium 网络栈，
     *   默认会照源端的 `max-age` 缓存）——不关它，同一份 URL 可能在本地命中一份旧副本，
     *   调用方看不出任何区别。
     * - `Cache-Control: no-cache` 是给**中间层**的：源端这份响应带 `public, max-age=300`，
     *   边缘（`cf-cache-status: HIT`）会照它缓存。带 `no-cache` 表示「可以存，但每次都必须回源验证」，
     *   这是唯一能收窄边缘那一层的办法。
     *
     * 说实话的部分：实测旧版窗口约 50 分钟，远超 5 分钟 TTL，更像边缘同时挂着两代副本。
     * 这两个头只能**收窄**窗口，不能承诺根治——真要知道这一轮读到哪一版，靠响应头记账（见下）。
     */
    cache: 'no-store' as const,
    headers: Object.freeze({ accept: 'application/json', 'cache-control': 'no-cache' })
  }),
  acceptedContentType: 'application/json'
})

export type CapitalConditionsPlatformFetch = (input: string, init: RequestInit) => Promise<Response>

/**
 * 决定「这份数是哪一版」的三个响应头。读不到就整个字段缺席——**不写空字符串**：
 * 「没有这个头」与「有这个头但值是空的」是两件事，混成空串以后没人分得清。
 */
export type CapitalConditionsResponseHeaders = Readonly<{
  etag?: string
  age?: string
  cfCacheStatus?: string
}>

export type CapitalConditionsHttpResult =
  | Readonly<{ state: 'available'; payload: unknown; acceptedBytes: number; responseHeaders?: CapitalConditionsResponseHeaders }>
  | Readonly<{ state: 'unavailable'; reason: 'response-body-too-large' | 'response-unavailable' }>

export function createCapitalConditionsHttpClient(deps: { platformFetch?: CapitalConditionsPlatformFetch }) {
  return {
    async requestStablecoinPayload(): Promise<CapitalConditionsHttpResult> {
      return request(deps.platformFetch, capitalConditionsTransportPolicy.stablecoinEndpoint, capitalConditionsTransportPolicy.maximumResponseBytes)
    },
    /**
     * The aggregate all-USD-stablecoin daily series. It is the **only** history this product reads:
     * the card derives its snapshot from it and the briefing backfill answers from it, so one metric
     * name keeps one universe. (The old per-asset USDT/USDC reader is gone.)
     */
    async requestStablecoinHistoryPayload(): Promise<CapitalConditionsHttpResult> {
      return request(deps.platformFetch, capitalConditionsTransportPolicy.stablecoinHistoryEndpoint, capitalConditionsTransportPolicy.stablecoinHistoryMaximumResponseBytes)
    }
  }
}

async function request(platformFetch: CapitalConditionsPlatformFetch | undefined, endpoint: string, maximumResponseBytes: number): Promise<CapitalConditionsHttpResult> {
      if (!platformFetch) return unavailable('response-unavailable')
      try {
        const response = await platformFetch(
          endpoint,
          capitalConditionsTransportPolicy.requestInit
        )
        if (response.status !== 200 || response.redirected || !isJsonResponse(response)) {
          await cancel(response.body)
          return unavailable('response-unavailable')
        }
        const declaredLength = parseContentLength(response.headers.get('content-length'))
        if (declaredLength === 'invalid' || (typeof declaredLength === 'number' && declaredLength > maximumResponseBytes)) {
          await cancel(response.body)
          return unavailable('response-body-too-large')
        }
        const body = await readBoundedJson(response.body, maximumResponseBytes)
        if (!body) return unavailable('response-unavailable')
        if (body.state === 'too-large') return unavailable('response-body-too-large')
        // 响应头在读完身体后取：顺序固定下来，读的人不必猜「先读头还是先读体」。
        const responseHeaders = readResponseHeaders(response.headers)
        return Object.freeze({
          state: 'available' as const,
          payload: body.payload,
          acceptedBytes: body.acceptedBytes,
          ...(responseHeaders === undefined ? {} : { responseHeaders })
        })
      } catch {
        return unavailable('response-unavailable')
      }
}

async function readBoundedJson(body: ReadableStream<Uint8Array> | null, maximumResponseBytes: number): Promise<
  | Readonly<{ state: 'available'; payload: unknown; acceptedBytes: number }>
  | Readonly<{ state: 'too-large' }>
  | undefined
> {
  if (!body) return undefined
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let acceptedBytes = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      const chunk = next.value
      if (!(chunk instanceof Uint8Array) || acceptedBytes + chunk.byteLength > maximumResponseBytes) {
        await reader.cancel()
        return Object.freeze({ state: 'too-large' as const })
      }
      chunks.push(chunk)
      acceptedBytes += chunk.byteLength
    }
    const bytes = new Uint8Array(acceptedBytes)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return Object.freeze({ state: 'available' as const, payload: JSON.parse(text) as unknown, acceptedBytes })
  } catch {
    await reader.cancel().catch(() => undefined)
    return undefined
  } finally {
    reader.releaseLock()
  }
}

function isJsonResponse(response: Response): boolean {
  return response.headers.get('content-type')?.toLowerCase().split(';', 1)[0] === capitalConditionsTransportPolicy.acceptedContentType
}

/**
 * 三个版本头，读不到就不放进结果。上限 200 字节：这三个头都是短值，超长的只可能是中间层塞了
 * 别的东西，记进日志既没用、又会把一行日志撑开。
 */
function readResponseHeaders(headers: Headers): CapitalConditionsResponseHeaders | undefined {
  const read = (name: string): string | undefined => {
    const value = headers.get(name)
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed.length === 0 || trimmed.length > 200 ? undefined : trimmed
  }
  const etag = read('etag')
  const age = read('age')
  const cfCacheStatus = read('cf-cache-status')
  if (etag === undefined && age === undefined && cfCacheStatus === undefined) return undefined
  return Object.freeze({
    ...(etag === undefined ? {} : { etag }),
    ...(age === undefined ? {} : { age }),
    ...(cfCacheStatus === undefined ? {} : { cfCacheStatus })
  })
}

function parseContentLength(value: string | null): number | 'invalid' | undefined {
  if (value === null) return undefined
  return /^(?:0|[1-9][0-9]*)$/.test(value) ? Number(value) : 'invalid'
}

async function cancel(body: ReadableStream<Uint8Array> | null): Promise<void> {
  await body?.cancel().catch(() => undefined)
}

function unavailable(reason: Extract<CapitalConditionsHttpResult, { state: 'unavailable' }>['reason']): Extract<CapitalConditionsHttpResult, { state: 'unavailable' }> {
  return Object.freeze({ state: 'unavailable', reason })
}
