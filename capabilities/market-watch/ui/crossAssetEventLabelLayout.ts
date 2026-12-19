/**
 * 事件名字（常驻在图上方那条带子里）的**几何**：宽度估算、夹边、以及「挨得近就叠一行」的排布。
 *
 * 为什么名字不在绘图区里（用户 2026-11-28 定）：名字画在曲线上就会盖住走势。现在它住在图上方一条
 * 带子里，带子按用到的行数长高——一点曲线都不挡，代价是那几天卡片高一点。
 *
 * 口径：名字是**文字**，宽度只能估——11px 档下中日韩字按整字宽、其余按 0.62 折算，再加药丸的内边距
 * 与边框。估算差几像素只影响两边留白；字号必须与 CSS 那条 `font-size: 11px` 一致（有用例对账）。
 *
 * 全是纯函数：进 DOM 的只有判据（`left` 像素、`data-row`、带子的高度）。
 */

/**
 * 名字用的字号（px）。与 `CrossAssetObservationPanel.css` 里那条 `font-size: 11px` 是同一个数——
 * 两边分叉，宽度估算就会算错一格，夹边与叠行跟着错。
 */
export const EVENT_LABEL_FONT_PX = 11
/** 药丸的横向开销：左右内边距 2×6 + 边框 2×1。 */
const EVENT_LABEL_CHROME_PX = 14
/** 名字的行距（px）= 药丸高（11px 字 × `--line-meta` 1.5 + 上下内边距 4 + 边框 2 ≈ 23）再加 1px 空隙。 */
export const EVENT_LABEL_ROW_PX = 24
/** 最多叠几行：带子越长，卡片越高；四行之外的事情密度已经不是这张图说得清的了。 */
export const EVENT_LABEL_MAX_ROW = 3

export type EventLabelPlacement = Readonly<{
  /** 药丸中心在图上的横坐标（px，从卡片左缘算起）——竖线在哪，名字就居中在哪。 */
  centerPx: number
  /** 叠到第几行（0 起）。 */
  row: number
}>

/**
 * 命名那块大概多宽（px）。**估算**，不量 DOM：差几个像素只让留白略宽或略窄，不会把字切掉。
 */
export function eventLabelWidth(label: string): number {
  let width = 0
  for (const character of label) width += /[\u2E80-\uFFFF]/u.test(character) ? EVENT_LABEL_FONT_PX : EVENT_LABEL_FONT_PX * .62
  return Math.ceil(width) + EVENT_LABEL_CHROME_PX
}

/**
 * 排布：**先夹边、再按横向重叠叠行**。
 *
 * - 夹边：名字居中在竖线上，但不许被卡片左缘或最后一格切掉，所以夹在数据区 `[leftInset, leftInset+trackWidth]`
 *   之内（第一格、最后一格的事件名字因此会往里让一点，仍然指向自己那条线）；
 * - 叠行：两块名字横轴上有交叠就不许同处一行，按事件顺序（时间从早到晚）放进最早能放下的那一行。
 */
export function placeEventLabels(
  items: readonly Readonly<{ leftPercent: number; label: string }>[],
  layout: Readonly<{ leftInset: number; trackWidth: number }>
): readonly EventLabelPlacement[] {
  const taken: (readonly [number, number])[][] = []
  return items.map(item => {
    const width = eventLabelWidth(item.label)
    const raw = layout.leftInset + item.leftPercent / 100 * layout.trackWidth
    const min = layout.leftInset + width / 2
    const max = Math.max(min, layout.leftInset + layout.trackWidth - width / 2)
    const centerPx = Math.min(Math.max(raw, min), max)
    const range: readonly [number, number] = [centerPx - width / 2, centerPx + width / 2]
    let row = 0
    while (row < EVENT_LABEL_MAX_ROW && (taken[row] ?? []).some(other => other[0] < range[1] && range[0] < other[1])) row += 1
    taken[row] = [...(taken[row] ?? []), range]
    return { centerPx, row }
  })
}

/** 带子要占几行高（含用到的最后一行）。没有事件时是 0（整条带子不渲染）。 */
export function eventLabelBandHeight(placements: readonly EventLabelPlacement[]): number {
  const rows = placements.reduce((deepest, placement) => Math.max(deepest, placement.row), -1) + 1
  return rows * EVENT_LABEL_ROW_PX
}
