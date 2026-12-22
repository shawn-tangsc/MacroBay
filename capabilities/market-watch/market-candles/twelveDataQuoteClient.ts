import type { MarketCandlesProvider } from './marketCandlesProviderPolicy'

/**
 * Twelve Data 的单只美股报价（`/quote`）。只把响应变成纯数据，并统一把错误映射成原因码：
 * 不在这里做限流、不在这里缓存、不在这里判 live/delayed/stale——那些各自有唯一一处。
 */
export type EquityQuoteFailureCode =
  | 'provider-rate-limited'
  | 'provider-unavailable'
  | 'credential-invalid'
  | 'instrument-unsupported'
  | 'no-quote-at-source'

export type EquityQuote = Readonly<{
  price: number
  change?: number
  changePercent?: number
  previousClose?: number
  open?: number
  high?: number
  low?: number
  volume?: number
  currency?: string
  /** 源时刻（毫秒 UTC）。源没给就不给——没有时刻的报价不许标 live。 */
  asOfMs?: number
}>

export type QuoteFetchOutcome =
  | Readonly<{ ok: true; quote: EquityQuote }>
  | Readonly<{ ok: false; code: EquityQuoteFailureCode }>

type Fetcher = (url: string) => Promise<Readonly<{ status: number; body: unknown }>>

function mapHttpFailure(status: number): EquityQuoteFailureCode {
  if (status === 401 || status === 403) return 'credential-invalid'
  if (status === 404) return 'instrument-unsupported'
  if (status === 429) return 'provider-rate-limited'
  return 'provider-unavailable'
}

function codeOfBody(body: unknown): EquityQuoteFailureCode | undefined {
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

const finiteNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined
  const num = Number(value)
  return Number.isFinite(num) ? num : undefined
}

const epochMsOf = (value: unknown): number | undefined => {
  const seconds = finiteNumber(value)
  if (seconds === undefined || seconds <= 0) return undefined
  return Math.round(seconds * 1000)
}

/** 统一品种名；响应里的 symbol 与请求不一致时不当成这只票的数据。 */
export function parseTwelveDataQuote(payload: unknown, expectedSymbol: string): QuoteFetchOutcome {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, code: 'provider-unavailable' }
  }
  const record = payload as Record<string, unknown>
  const bodyCode = codeOfBody(record)
  if (bodyCode !== undefined) return { ok: false, code: bodyCode }
  const symbol = typeof record['symbol'] === 'string' ? record['symbol'].toUpperCase() : undefined
  if (symbol !== undefined && symbol !== expectedSymbol.toUpperCase()) {
    return { ok: false, code: 'provider-unavailable' }
  }
  const price = finiteNumber(record['close'])
  if (price === undefined || price <= 0) return { ok: false, code: 'no-quote-at-source' }
  const previousClose = finiteNumber(record['previous_close'])
  const change = previousClose !== undefined && previousClose > 0 ? price - previousClose : undefined
  const changePercent = change !== undefined && previousClose !== undefined && previousClose > 0
    ? (change / previousClose) * 100
    : undefined
  const volume = finiteNumber(record['volume'])
  const asOfMs = epochMsOf(record['last_quote_at']) ?? epochMsOf(record['timestamp'])
  const currency = typeof record['currency'] === 'string' && record['currency'].length > 0 ? record['currency'] : undefined
  const open = finiteNumber(record['open'])
  const high = finiteNumber(record['high'])
  const low = finiteNumber(record['low'])
  return {
    ok: true,
    quote: {
      price,
      ...(change === undefined ? {} : { change }),
      ...(changePercent === undefined ? {} : { changePercent }),
      ...(previousClose === undefined ? {} : { previousClose }),
      ...(open === undefined ? {} : { open }),
      ...(high === undefined ? {} : { high }),
      ...(low === undefined ? {} : { low }),
      ...(volume !== undefined && volume >= 0 ? { volume } : {}),
      ...(currency === undefined ? {} : { currency }),
      ...(asOfMs === undefined ? {} : { asOfMs })
    }
  }
}

export function createTwelveDataQuoteClient(input: Readonly<{
  fetch: Fetcher
}>) {
  const sendRequest = input.fetch
  async function fetchQuote(prepared: Readonly<{
    provider: MarketCandlesProvider
    symbol: string
    credential: string
  }>): Promise<QuoteFetchOutcome> {
    const url = `${prepared.provider.baseUrl}/quote?symbol=${encodeURIComponent(prepared.symbol)}` +
      `&apikey=${encodeURIComponent(prepared.credential)}`
    let response: Awaited<ReturnType<Fetcher>>
    try {
      response = await sendRequest(url)
    } catch {
      return { ok: false, code: 'provider-unavailable' }
    }
    if (response.status !== 200) return { ok: false, code: mapHttpFailure(response.status) }
    return parseTwelveDataQuote(response.body, prepared.symbol)
  }

  return { fetchQuote }
}

export type TwelveDataQuoteClient = ReturnType<typeof createTwelveDataQuoteClient>
