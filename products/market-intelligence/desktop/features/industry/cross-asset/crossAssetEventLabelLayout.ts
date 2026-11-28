/**
 * 常驻名字的**几何**：宽度估算、挂哪一侧、以及「挨得近就叠一行」的排布。
 *
 * 从 `CrossAssetReturnChart.tsx` 里抽出来（那个文件已经贴着 500 行线）：这里全是纯函数，进 DOM 的只有
 * 判据（`data-side` / `data-row` / 行内 `top`），颜色与摆放的样式仍在 `CrossAssetObservationPanel.css`。
 *
 * 口径：名字是**文字**，所以宽度只能估——11px 档下中日韩字按整字宽、其余按 0.62 折算，再加药丸的
 * 内边距与边框。估算差几像素只影响空档宽窄；翻边与叠行的判据都建立在这个估算上，所以字号必须与 CSS
 * 那条 `font-size: 11px` 一致（有用例对账）。
 */

/**
 * 竖线名字那块「药丸」的横向开销（px）：左右内边距 2×6 + 边框 2×1。
 * 字号与 CSS 那条 `font-size: 11px` 是同一个数，有用例对账——两边分叉，翻边就会算错一格。
 */
export const EVENT_LABEL_FONT_PX = 11
const EVENT_LABEL_CHROME_PX = 14
/** 线与名字之间留的空档（px）。 */
const EVENT_LABEL_GAP_PX = 8

/**
 * 名字那块大概多宽（px）。**估算**，不量 DOM：同一句话在 11px 档下，中日韩字按整字宽算、其余按 0.62
 * 折算，够判断「左边放不放得下」——差几个像素只会让空档略宽或略窄，不会把字挤出绘图区。
 */
export function eventLabelWidth(label: string): number {
  let width = 0
  for (const character of label) width += /[\u2E80-\uFFFF]/u.test(character) ? EVENT_LABEL_FONT_PX : EVENT_LABEL_FONT_PX * .62
  return Math.ceil(width) + EVENT_LABEL_CHROME_PX
}

/**
 * 名字挂在线哪一侧（用户 2026-11-27：常驻在线的顶部，左边放不下就翻到右边）。
 *
 * 坐标是**数据区**的百分比（与竖线同一套）：`trackWidth` 是数据区宽，先算出线左边还剩多少像素，
 * 够放下整块名字（含空档）就挂左侧、否则翻到右侧。整段视窗时线不会落在最左端以外，所以两侧总有一边放得下。
 */
export function eventLabelSide(input: Readonly<{ leftPercent: number; trackWidth: number; label: string }>): 'left' | 'right' {
  const room = input.leftPercent / 100 * input.trackWidth
  return room >= eventLabelWidth(input.label) + EVENT_LABEL_GAP_PX ? 'left' : 'right'
}

/**
 * 名字的行距（px）= 药丸高（11px 字 × `--line-meta` 1.5 + 上下内边距 4 + 边框 2 ≈ 23）再加 1px 空隙。
 * 这两个数一起决定「叠行之后还压不压得住」：实测量过药丸高 23，行距写 20 时第二行会压掉 3px（探针抓到的）。
 */
export const EVENT_LABEL_ROW_PX = 24
/** 最多叠到第几行：图框地板高 116，第 0..3 行（底 99）刚好放得下，第 4 行就出图了。 */
export const EVENT_LABEL_MAX_ROW = 3

export type EventLabelPlacement = Readonly<{ side: 'left' | 'right'; row: number }>

/**
 * 常驻名字的排布：**先判左右，再按横向重叠叠行**（用户 2026-11-27 真机：「两个信息板互相覆盖了」）。
 *
 * 两块名字在横轴上只要有交叠就不许同处一行——按事件顺序（时间从早到晚）贪心放进最早能放下的那一行，
 * 于是挨得近的两件事会一上一下，而不是压成一团。超过 `EVENT_LABEL_MAX_ROW` 行时留在最后一行（叠行
 * 也比让名字跑到图框外面强）；到那一步说明这一段的事件密度已经不是这张图能画清的了。
 */
export function placeEventLabels(
  items: readonly Readonly<{ leftPercent: number; trackWidth: number; label: string }>[]
): readonly EventLabelPlacement[] {
  const taken: (readonly [number, number])[][] = []
  return items.map(item => {
    const side = eventLabelSide(item)
    const x = item.leftPercent / 100 * item.trackWidth
    const width = eventLabelWidth(item.label)
    const range: readonly [number, number] = side === 'left'
      ? [x - EVENT_LABEL_GAP_PX - width, x - EVENT_LABEL_GAP_PX]
      : [x + EVENT_LABEL_GAP_PX, x + EVENT_LABEL_GAP_PX + width]
    let row = 0
    while (row < EVENT_LABEL_MAX_ROW && (taken[row] ?? []).some(other => other[0] < range[1] && range[0] < other[1])) row += 1
    taken[row] = [...(taken[row] ?? []), range]
    return { side, row }
  })
}
