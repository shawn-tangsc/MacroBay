/**
 * 视窗：百分比（0–100）。ECharts 的 `dataZoom` 与「从哪一格画到哪一格」都用这套坐标。
 */
export type Zoom = Readonly<{ start: number; end: number }>

/**
 * 某一时刻在**某个视窗**里的横向百分比（0–100）；视窗外返回 `undefined`（那条线不画）。
 *
 * 坐标口径：`firstMs..lastMs` 是横轴的首尾两格，`zoom` 是视窗百分比。**这是唯一一处**——组件渲染时
 * 用它算初值，ECharts 每画完一帧也用它把线挪到最新视窗（见画图那个 effect 里的 `syncEventLines`），
 * 两处各写一份就会「曲线动了、线没动」。
 */
export function linePercentInWindow(input: Readonly<{
  atMs: number; firstMs: number; lastMs: number; zoom: Zoom
}>): number | undefined {
  const { atMs, firstMs, lastMs, zoom } = input
  /**
   * **先判有限**（2026-12-10，用户报「CPI 落在 06:55」的根因）。
   *
   * 空串时刻解析出来是 `NaN`，而 `NaN < 0` 与 `NaN > 100` **都是 false** —— 下面那条窗口检查
   * 于是被它绕过，函数把 `NaN` 当坐标返回，画出来就是一条落在图中间、位置毫无意义的线。
   * 三个数都必须是有限数，否则一律「不画」。
   */
  if (!Number.isFinite(atMs) || !Number.isFinite(firstMs) || !Number.isFinite(lastMs)) return undefined
  const span = zoom.end - zoom.start
  if (lastMs <= firstMs || span <= 0) return undefined
  const percent = ((atMs - firstMs) / (lastMs - firstMs) * 100 - zoom.start) / span * 100
  return percent < 0 || percent > 100 ? undefined : percent
}
