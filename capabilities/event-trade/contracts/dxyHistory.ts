/**
 * 事件交易 · DXY 走势历史读口契约（工作台 DXY 卡片走势图用）。
 *
 * 数据源是 macro-market 已存的同一份序列（dxy-real / dxy-synthetic，一个点 15 分钟/小时），
 * 按当前快照同一偏好取序列：真实指数还新鲜就用真实，否则用合成指数并标合成。
 * 没有历史点是 empty，读口未接线/读失败是 unavailable，两者不合并。
 */
export type MacroSeriesHistoryPoint = Readonly<{ at: string; value: number }>

export type DxyHistoryView =
  | Readonly<{
    state: 'available'
    seriesId: 'dxy-real' | 'dxy-synthetic'
    synthetic: boolean
    from: string
    to: string
    points: readonly MacroSeriesHistoryPoint[]
  }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reason: string }>
