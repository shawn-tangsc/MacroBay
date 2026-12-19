import type { MarketCandle } from './marketCandlesStore'
import type { MarketCandlesFailureCode, MarketCandlesProvider } from './marketCandlesProviderPolicy'

/**
 * Twelve Data 的日线拉取。只做一件事：把一段区间取回来、变成 `MarketCandle`。
 *
 * 不在这里做限流、不在这里落库、不在这里判断「该不该取」——那些在上层。
 * 错误一律映射成 `MarketCandlesFailureCode`：调用方拿到的永远是「哪一类失败」，
 * 不是一句「拿不到」。
 */
export type CandleFetchOutcome =
  | Readonly<{ ok: true; candles: readonly MarketCandle[]; delayed: boolean }>
  | Readonly<{ ok: false; code: MarketCandlesFailureCode }>

type Fetcher = (url: string) => Promise<Readonly<{ status: number; body: unknown }>>

const DAY_MS = 86_400_000

function mapHttpFailure(status: number): MarketCandlesFailureCode {
  if (status === 401 || status === 403) return 'credential-invalid'
  if (status === 404) return 'instrument-unsupported'
  if (status === 429) return 'provider-rate-limited'
  return 'provider-unavailable'
}

function codeOfBody(body: unknown): MarketCandlesFailureCode | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const record = body as Record<string, unknown>
  const status = record['status']
  const code = typeof record['code'] === 'number' ? record['code'] : undefined
  if (status !== 'error' && code === undefined) return undefined
  if (code === 401 || code === 403) return 'credential-invalid'
  if (code === 404) return 'instrument-unsupported'
  if (code === 429) return 'provider-rate-limited'
  if (typeof record['message'] === 'string' && record['message'].toLowerCase().includes('not found')) return 'instrument-unsupported'
  return 'provider-unavailable'
}

export function createTwelveDataCandlesClient(input: Readonly<{
  fetch: Fetcher
  now: () => number
}>) {
  const sendRequest = input.fetch

  async function fetchDaily(prepared: Readonly<{
    provider: MarketCandlesProvider
    symbol: string
    outputSize: number
    credential: string
  }>): Promise<CandleFetchOutcome> {
    const url = `${prepared.provider.baseUrl}/time_series?symbol=${encodeURIComponent(prepared.symbol)}` +
      `&interval=1day&outputsize=${prepared.outputSize}&apikey=${encodeURIComponent(prepared.credential)}`
    let response: Awaited<ReturnType<Fetcher>>
    try {
      response = await sendRequest(url)
    } catch {
      return { ok: false, code: 'provider-unavailable' }
    }
    if (response.status !== 200) return { ok: false, code: mapHttpFailure(response.status) }
    const bodyCode = codeOfBody(response.body)
    if (bodyCode !== undefined) return { ok: false, code: bodyCode }

    const record = response.body as Record<string, unknown> | null
    const values = record === null ? undefined : record['values']
    if (!Array.isArray(values)) return { ok: false, code: 'provider-unavailable' }
    const nowMs = input.now()
    const startOfTodayMs = Math.floor(nowMs / DAY_MS) * DAY_MS
    const candles: MarketCandle[] = []
    for (const raw of values) {
      if (typeof raw !== 'object' || raw === null) continue
      const row = raw as Record<string, unknown>
      const datetime = typeof row['datetime'] === 'string' ? row['datetime'] : undefined
      if (datetime === undefined) continue
      const openMs = Date.parse(`${datetime}T00:00:00Z`)
      if (!Number.isFinite(openMs)) continue
      // 未收盘的那一根不进「已收盘」表：今天这根收盘前出现是正常的，不许当缺口去反复外呼。
      if (openMs >= startOfTodayMs) continue
      const numbers = ['open', 'high', 'low', 'close'].map(key => Number(row[key]))
      if (numbers.some(value => !Number.isFinite(value))) continue
      const volumeRaw = Number(row['volume'])
      candles.push({
        symbol: prepared.symbol,
        interval: '1d',
        openMs,
        sourceId: prepared.provider.providerId,
        open: numbers[0]!, high: numbers[1]!, low: numbers[2]!, close: numbers[3]!,
        volume: Number.isFinite(volumeRaw) && volumeRaw > 0 ? volumeRaw : undefined,
        observedAtMs: nowMs,
      })
    }
    candles.sort((left, right) => left.openMs - right.openMs)
    return { ok: true, candles, delayed: false }
  }

  return { fetchDaily }
}

export type TwelveDataCandlesClient = ReturnType<typeof createTwelveDataCandlesClient>
