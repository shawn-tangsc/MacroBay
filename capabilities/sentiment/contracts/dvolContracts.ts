/**
 * DVOL 读数的形状（从产品 `option-skew/deribitDvolClient.ts` 迁入）。
 *
 * 与 VIX 分开、与情绪指数分开：这里只是读数与其采集时刻，不含方向与阈值。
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
