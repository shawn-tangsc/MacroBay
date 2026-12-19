import type { DivergenceBound, DivergenceLeg, MarketDivergenceResult } from '../contracts/marketDivergence'

/**
 * 背离面板的视图类型（第⑥层归能力包 ui 自己定义，供面板渲染；产品侧模型从这里取同一份类型）。
 */
export type DashboardDivergenceViewState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'unavailable'; reason: 'all-legs-missing' | 'query-failed' | 'invalid-clock' | 'too-large' | 'bad-payload' | 'bad-answer'; missing: readonly DivergenceLeg['id'][] }>
  | Readonly<{ state: 'empty'; withheld: readonly DivergenceWithheldView[] }>
  | Readonly<{ state: 'available'; rows: readonly DivergenceRowView[]; withheld: readonly DivergenceWithheldView[] }>

export type DivergenceWithheldView = Readonly<{
  pairId: string
  reason: 'window-mismatch' | 'leg-missing' | 'leg-stale' | 'leg-unavailable'
  leg: DivergenceLeg['id']
  /** The instant the leg stopped, when the reason is a window mismatch. */
  observedAt?: string
}>

export type DivergenceRowView = Readonly<{
  pairId: string
  direction: 'bearish' | 'bullish' | 'unpriced'
  /** `observedAt` rides along so the chip's detail can say how fresh each leg is. */
  legs: readonly Readonly<{ id: DivergenceLeg['id']; text: string; observedAt: string }>[]
  /** 判定那一刻用的界，只展示不推导（阈值与配对规则都在契约里）。 */
  bound?: DivergenceBound
}>
