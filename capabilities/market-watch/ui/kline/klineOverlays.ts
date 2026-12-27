/**
 * 调用方叠加到行情 K 线主图上的只读规则层（例如交易厅的区间带/失效线/事件标记）。
 * 只追加 priceLine 与 series markers，不写库、不改 K 线、成交量或指标绘制。
 */
export type KlineOverlayMarkerPosition = 'aboveBar' | 'belowBar'
export type KlineOverlayMarkerShape = 'circle' | 'square' | 'arrowUp' | 'arrowDown'

export type KlineOverlayMarker = Readonly<{
  /** 标记落在哪根 K 线上：开盘时刻（毫秒 UTC，与 KlineBarValues.openMs 同口径）。 */
  time: number
  position: KlineOverlayMarkerPosition
  shape: KlineOverlayMarkerShape
  color: string
  text?: string
}>

export type KlineOverlays = Readonly<{
  /** 区间带的 [下沿, 上沿] 价格；null/缺省不画带。 */
  band?: readonly [number, number] | null
  /** 失效线价格；null/缺省不画。 */
  invalidation?: number | null
  /** 计划入场线价格；null/缺省不画；规则退役时不画。 */
  entry?: number | null
  /** 止盈线价格；null/缺省不画；规则退役时不画。 */
  takeProfit?: number | null
  /** 区间方向决定带/线用的主题色：阻力用 caution，支撑用 info。 */
  dir?: 'resistance' | 'support'
  /** 退役状态不画失效线/计划入场线/止盈线；缺省按活跃处理。 */
  status?: string
  /** 信号/状态 markers（突破/翻转/扫过/退役等），由调用方自行决定 shape/color/text。 */
  markers?: readonly KlineOverlayMarker[]
}>
