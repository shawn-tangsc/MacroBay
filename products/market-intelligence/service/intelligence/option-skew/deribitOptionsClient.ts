import {
  optionSkewPolicy,
  type DeribitOptionInstrument,
  type DeribitOptionQuote
} from './optionSkewPolicy'

/** The platform fetch is proxy-aware; this client never opens its own transport. */
export type OptionSkewFetch = (url: string, init: RequestInit) => Promise<Response>

export type OptionSkewFailureCode = 'connection-unavailable' | 'upstream-http-error' | 'upstream-shape-invalid'

/**
 * 同一次采集里一个币种的原始链（R46 §5）：到期规模按币种各算一行，偏斜只用 BTC。
 * **不保存期**——契约与存储都不该拿到整条链。
 */
export type DeribitCurrencyChain = Readonly<{
  currency: 'BTC' | 'ETH'
  instruments: readonly DeribitOptionInstrument[]
  quotes: readonly DeribitOptionQuote[]
}>

export type DeribitChainSnapshot =
  | Readonly<{
    state: 'available'
    /** BTC 链：偏斜卡一直用的那一条（与 `chains` 里的 BTC 是同一份数据）。 */
    instruments: readonly DeribitOptionInstrument[]
    quotes: readonly DeribitOptionQuote[]
    /** 这一轮读到的链：BTC 一定有；ETH 拉失败时缺席，原因见 `missingCurrencies`。 */
    chains: readonly DeribitCurrencyChain[]
    missingCurrencies: readonly ('BTC' | 'ETH')[]
    /** When the two requests were made (the collector's clock), not the venue's. */
    observedAt: string
  }>
  | Readonly<{ state: 'unavailable'; failureCode: OptionSkewFailureCode }>

export type DeribitProbeResult =
  | Readonly<{ state: 'available' }>
  | Readonly<{ state: 'unavailable'; failureCode: OptionSkewFailureCode }>

export type DeribitOptionsClient = Readonly<{
  fetchChain: (nowMs: number) => Promise<DeribitChainSnapshot>
  /** One index-price call only: the settings page must not pull a whole chain to test a proxy. */
  probe: () => Promise<DeribitProbeResult>
}>

const REQUEST_TIMEOUT_MS = 30_000

/**
 * Two GETs per round: the listed contracts, then one summary per contract.
 *
 * Reading each contract's own ticker would be hundreds of requests a round and would get the app
 * throttled; the summary endpoint answers the whole chain at once. Field names and the unit of
 * `mark_iv` are the venue's own, verified against a real response before release (design §13.1).
 */
export function createDeribitOptionsClient(deps: { fetch?: OptionSkewFetch }): DeribitOptionsClient {
  const fetchImpl = deps.fetch

  async function getJson(url: string): Promise<{ state: 'ok'; payload: unknown } | { state: 'failed'; failureCode: OptionSkewFailureCode }> {
    if (!fetchImpl) return { state: 'failed', failureCode: 'connection-unavailable' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const response = await fetchImpl(url, { method: 'GET', signal: controller.signal })
      if (response.status !== 200) return { state: 'failed', failureCode: 'upstream-http-error' }
      const body = await response.text()
      try {
        return { state: 'ok', payload: JSON.parse(body) }
      } catch {
        return { state: 'failed', failureCode: 'upstream-shape-invalid' }
      }
    } catch {
      // A refused connection, a DNS failure through a dead proxy and our own timeout are one state
      // for the reader: "could not reach the venue". The proxy's own message is not our diagnosis.
      return { state: 'failed', failureCode: 'connection-unavailable' }
    } finally {
      clearTimeout(timer)
    }
  }

  /** 一个币种的两个 GET；任何一步不成立返回 `undefined`（由调用方决定是致命还是缺一条腿）。 */
  async function fetchCurrency(currency: 'BTC' | 'ETH'): Promise<DeribitCurrencyChain | undefined> {
    const base = optionSkewPolicy.baseUrl
    const instrumentsResult = await getJson(`${base}/get_instruments?currency=${currency}&kind=option&expired=false`)
    if (instrumentsResult.state === 'failed') return undefined
    const instruments = readInstruments(instrumentsResult.payload)
    if (!instruments) return undefined
    const summaryResult = await getJson(`${base}/get_book_summary_by_currency?currency=${currency}&kind=option`)
    if (summaryResult.state === 'failed') return undefined
    const quotes = readQuotes(summaryResult.payload)
    if (!quotes) return undefined
    return Object.freeze({ currency, instruments, quotes })
  }

  return Object.freeze({
    async fetchChain(nowMs: number): Promise<DeribitChainSnapshot> {
      const base = optionSkewPolicy.baseUrl
      const currency = optionSkewPolicy.currency
      const instrumentsResult = await getJson(`${base}/get_instruments?currency=${currency}&kind=option&expired=false`)
      if (instrumentsResult.state === 'failed') return { state: 'unavailable', failureCode: instrumentsResult.failureCode }
      const instruments = readInstruments(instrumentsResult.payload)
      if (!instruments) return { state: 'unavailable', failureCode: 'upstream-shape-invalid' }

      const summaryResult = await getJson(`${base}/get_book_summary_by_currency?currency=${currency}&kind=option`)
      if (summaryResult.state === 'failed') return { state: 'unavailable', failureCode: summaryResult.failureCode }
      const quotes = readQuotes(summaryResult.payload)
      if (!quotes) return { state: 'unavailable', failureCode: 'upstream-shape-invalid' }

      const btc: DeribitCurrencyChain = Object.freeze({ currency: 'BTC' as const, instruments, quotes })
      // ETH 是**附加**的一条腿（R46 §5）：它失败不许把偏斜那一轮也判失败——那是两张卡共用的一轮采集，
      // 一张卡的腿断了，另一张照常出数；缺的那条在详情里说「读不到」，不是把整轮说成没采集。
      const eth = await fetchCurrency('ETH')
      const chains = Object.freeze(eth === undefined ? [btc] : [btc, eth])
      return {
        state: 'available', instruments, quotes, chains,
        missingCurrencies: Object.freeze(eth === undefined ? ['ETH'] as const : []),
        observedAt: new Date(nowMs).toISOString()
      }
    },

    async probe(): Promise<DeribitProbeResult> {
      const result = await getJson(`${optionSkewPolicy.baseUrl}/get_index_price?index_name=btc_usd`)
      if (result.state === 'failed') return { state: 'unavailable', failureCode: result.failureCode }
      const price = readIndexPrice(result.payload)
      return price === undefined
        ? { state: 'unavailable', failureCode: 'upstream-shape-invalid' }
        : { state: 'available' }
    }
  })
}

/** The payload's own shape, read once. Anything that is not a usable contract is skipped. */
function readInstruments(payload: unknown): DeribitOptionInstrument[] | undefined {
  const result = (payload as { result?: unknown } | null)?.result
  if (!Array.isArray(result)) return undefined
  const instruments: DeribitOptionInstrument[] = []
  for (const entry of result) {
    const row = entry as Record<string, unknown>
    const name = row.instrument_name
    const expiry = row.expiration_timestamp
    const strike = row.strike
    const optionType = row.option_type
    if (typeof name !== 'string' || typeof expiry !== 'number' || typeof strike !== 'number') continue
    if (optionType !== 'call' && optionType !== 'put') continue
    if (!Number.isFinite(expiry) || !Number.isFinite(strike) || strike <= 0) continue
    const contractSize = Number(row.contract_size)
    const settlementPeriod = row.settlement_period
    instruments.push({
      instrumentName: name, expiryMs: expiry, strike, optionType,
      ...(Number.isFinite(contractSize) && contractSize > 0 ? { contractSize } : {}),
      ...(typeof settlementPeriod === 'string' && settlementPeriod !== '' ? { settlementPeriod } : {})
    })
  }
  return instruments.length > 0 ? instruments : undefined
}

function readQuotes(payload: unknown): DeribitOptionQuote[] | undefined {
  const result = (payload as { result?: unknown } | null)?.result
  if (!Array.isArray(result)) return undefined
  const quotes: DeribitOptionQuote[] = []
  for (const entry of result) {
    const row = entry as Record<string, unknown>
    const name = row.instrument_name
    if (typeof name !== 'string') continue
    const markIv = Number(row.mark_iv)
    if (!Number.isFinite(markIv)) continue
    /**
     * **缺 `open_interest` 不许当 0**：0 是「这条合约无人持仓」这个真实的数，缺失是「不知道」。
     * 当成 0 会让到期规模静默少算一截却仍然 `available`——与「面值不许硬编码 1」同一类错。
     * 这里直接不出这条摘要：聚合侧于是把它数成 `noQuote`（整档「未提供」），偏斜那一侧本来也会
     * 按 `minimumOpenInterestExclusive: 0` 排除它，所以口径没有第二套。
     */
    const openInterest = Number(row.open_interest)
    if (!Number.isFinite(openInterest) || openInterest < 0) continue
    quotes.push({
      instrumentName: name,
      markIv,
      bidPrice: numberOrZero(row.bid_price),
      askPrice: numberOrZero(row.ask_price),
      openInterest,
      ...(Number.isFinite(Number(row.underlying_price)) && Number(row.underlying_price) > 0
        ? { underlyingPrice: Number(row.underlying_price) }
        : {})
    })
  }
  return quotes.length > 0 ? quotes : undefined
}

function readIndexPrice(payload: unknown): number | undefined {
  const result = (payload as { result?: unknown } | null)?.result
  if (!result || typeof result !== 'object') return undefined
  const price = Number((result as Record<string, unknown>).index_price)
  return Number.isFinite(price) && price > 0 ? price : undefined
}

function numberOrZero(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}