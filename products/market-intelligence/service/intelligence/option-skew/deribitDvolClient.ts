import { optionSkewPolicy } from './optionSkewPolicy'

/**
 * 加密波动率读数（Chief 2026-12-13：波动率是 risk-on/off 的三条领先腿之一，归寅虎）。
 *
 * 走**已有的** Deribit 通道（`option-skew` 那一条，同一个 `deribit-options` 源），不新开源：
 * 一次读两个指数的当前值，DVOL 与 VIX 分开写，不与情绪指数混成一句「波动率」。
 *
 * 口径（用户 2026-12-13）：
 * - 波动率测的是**恐慌的速度**：价格跌 1% 时波动率是平还是翻倍，是两种环境；
 * - VIX 只作风险偏好读数，**不给方向**，也不当点位依据；
 * - DVOL 是加密期权市场的隐含波动率指数（Deribit 口径），与 VIX 各说各的，不合并；
 * - 缺哪一条就写缺哪一条，不许拿另一条顶替，也不许把「读不到」写成「波动率低」。
 */
export type DvolIndex = 'BTC' | 'ETH'

export type DvolReading = Readonly<{
  index: DvolIndex
  /** 指数当前值（百分数刻度：68.37 表示 68.37%）。 */
  value: number
  observedAt: string
}>

export type DvolFailureCode = 'connection-unavailable' | 'upstream-http-error' | 'upstream-shape-invalid'

export type DvolSnapshot =
  | Readonly<{
    state: 'available'
    readings: readonly DvolReading[]
    /** 这一轮没读到的那条腿；BTC 与 ETH 各自独立，不互相顶替。 */
    missing: readonly DvolIndex[]
    observedAt: string
  }>
  | Readonly<{ state: 'unavailable'; failureCode: DvolFailureCode }>

export type DeribitDvolClient = Readonly<{
  /** 一次读两个指数；两个都失败才算这一轮不可用。 */
  fetchDvol: (nowMs: number) => Promise<DvolSnapshot>
}>

const REQUEST_TIMEOUT_MS = 30_000

/** 指数名是 Deribit 自己的：`btcdvol_usdc` / `ethdvol_usdc`（DVOL 就发布在这两个名字下）。 */
const INDEX_NAMES: Readonly<Record<DvolIndex, string>> = Object.freeze({
  BTC: 'btcdvol_usdc',
  ETH: 'ethdvol_usdc'
})

type JsonResult = { state: 'ok'; payload: unknown } | { state: 'failed'; failureCode: DvolFailureCode }

/**
 * 与偏斜共用的 venue 客户端写法：平台 fetch 注入（代理感知），这里不开自己的传输。
 * 每轮两个 GET，远低于公共限流。
 */
export function createDeribitDvolClient(deps: { fetch?: (url: string, init: RequestInit) => Promise<Response> }): DeribitDvolClient {
  const fetchImpl = deps.fetch

  async function getJson(url: string): Promise<JsonResult> {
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
      return { state: 'failed', failureCode: 'connection-unavailable' }
    } finally {
      clearTimeout(timer)
    }
  }

  async function fetchOne(index: DvolIndex): Promise<{ state: 'ok'; value: number } | { state: 'failed'; failureCode: DvolFailureCode }> {
    const result = await getJson(`${optionSkewPolicy.baseUrl}/get_index_price?index_name=${INDEX_NAMES[index]}`)
    if (result.state === 'failed') return result
    const value = readIndexPrice(result.payload)
    return value === undefined ? { state: 'failed', failureCode: 'upstream-shape-invalid' } : { state: 'ok', value }
  }

  return Object.freeze({
    async fetchDvol(nowMs: number): Promise<DvolSnapshot> {
      const observedAt = new Date(nowMs).toISOString()
      const results = await Promise.all([
        fetchOne('BTC').then((result) => ({ index: 'BTC' as const, result })),
        fetchOne('ETH').then((result) => ({ index: 'ETH' as const, result }))
      ])
      const readings: DvolReading[] = []
      const missing: DvolIndex[] = []
      for (const entry of results) {
        if (entry.result.state === 'ok') readings.push(Object.freeze({ index: entry.index, value: entry.result.value, observedAt }))
        else missing.push(entry.index)
      }
      if (readings.length === 0) {
        // 两条都没读到才算这一轮不可用；失败码取先到的那条，供排障，不给读者当方向。
        const first = results.find((entry) => entry.result.state === 'failed')
        return { state: 'unavailable', failureCode: first?.result.state === 'failed' ? first.result.failureCode : 'upstream-shape-invalid' }
      }
      return { state: 'available', readings: Object.freeze(readings), missing: Object.freeze(missing), observedAt }
    }
  })
}

/** `{ result: { index_price: number } }`；非正数、非有限数都当形状不对，不猜默认值。 */
function readIndexPrice(payload: unknown): number | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const result = (payload as Record<string, unknown>).result
  if (result === null || typeof result !== 'object') return undefined
  const price = (result as Record<string, unknown>).index_price
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : undefined
}
