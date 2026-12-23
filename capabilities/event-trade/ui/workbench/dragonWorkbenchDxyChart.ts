/**
 * DXY 走势图：按图表实际像素尺寸画（viewBox = 实际宽高，1:1），文字不再被横向拉伸；
 * 鼠标移入时出十字线、圆点和日期 + 数值提示，光标为十字。
 */
export type DxyHistoryPoint = Readonly<{ at: string; value: number }>

type ChartState = Readonly<{
  points: readonly DxyHistoryPoint[]
  W: number
  H: number
  X0: number
  X1: number
  Y0: number
  Y1: number
  xOf: (index: number) => number
  yOf: (value: number) => number
}>

const states = new WeakMap<SVGSVGElement, ChartState>()

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function dayLabel(iso: string): string {
  return iso.slice(5, 10)
}

function tipLabel(point: DxyHistoryPoint): string {
  const d = new Date(point.at)
  const when = Number.isNaN(d.getTime())
    ? dayLabel(point.at)
    : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return `${when}  ${point.value.toFixed(2)}`
}

function chartSize(svg: SVGSVGElement): Readonly<{ W: number; H: number }> {
  return { W: svg.clientWidth || 640, H: svg.clientHeight || 108 }
}

function syncViewBox(svg: SVGSVGElement): Readonly<{ W: number; H: number }> {
  const size = chartSize(svg)
  svg.setAttribute('viewBox', `0 0 ${size.W} ${size.H}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  return size
}

export function showDxyChartMessage(svg: SVGSVGElement, text: string): void {
  const { W, H } = syncViewBox(svg)
  states.delete(svg)
  svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="grid">${text}</text>`
}

export function drawDxyChart(svg: SVGSVGElement, points: readonly DxyHistoryPoint[]): void {
  if (points.length < 2) {
    showDxyChartMessage(svg, '走势点不足')
    return
  }
  const { W, H } = syncViewBox(svg)
  const values = points.map((point) => point.value)
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (lo === hi) { lo -= 0.5; hi += 0.5 }
  const pad = (hi - lo) * 0.08
  lo -= pad; hi += pad
  const X0 = 12; const X1 = W - 12
  const Y0 = Math.max(8, H * 0.12); const Y1 = H - 24
  const xOf = (index: number): number => X0 + (X1 - X0) * index / (points.length - 1)
  const yOf = (value: number): number => Y1 - (value - lo) / (hi - lo) * (Y1 - Y0)
  const polyline = points.map((point, index) => `${Math.round(xOf(index))},${Math.round(yOf(point.value))}`).join(' ')
  const n = points.length
  const labelIndexes = [...new Set([0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1])]
  const labels = labelIndexes.map((index, position) => {
    const anchor = position === 0 ? 'start' : position === labelIndexes.length - 1 ? 'end' : 'middle'
    return `<text text-anchor="${anchor}" x="${Math.round(xOf(index))}" y="${H - 6}">${dayLabel(points[index]!.at)}</text>`
  }).join('')
  svg.innerHTML =
    `<line class="axis" x1="${X0}" x2="${X1}" y1="${Y1}" y2="${Y1}"></line>` +
    `<polyline fill="none" points="${polyline}" stroke="var(--blue)" stroke-width="1.7"></polyline>` +
    `<line class="dxy-cross" x1="0" x2="0" y1="${Y0}" y2="${Y1}" style="display:none"></line>` +
    `<circle class="dxy-dot" cx="0" cy="0" r="3.5" style="display:none"></circle>` +
    `<g class="dxy-tip" style="display:none"><rect class="dxy-tip-rect" x="0" y="0" width="0" height="20" rx="4"></rect>` +
    `<text class="dxy-tip-text" x="0" y="14"></text></g>` +
    labels
  states.set(svg, { points, W, H, X0, X1, Y0, Y1, xOf, yOf })
}

function showAt(svg: SVGSVGElement, state: ChartState, clientX: number, clientY: number): void {
  const ctm = svg.getScreenCTM()
  if (ctm === null) return
  const point = svg.createSVGPoint()
  point.x = clientX; point.y = clientY
  const local = point.matrixTransform(ctm.inverse())
  const ratio = (local.x - state.X0) / (state.X1 - state.X0)
  const index = Math.max(0, Math.min(state.points.length - 1, Math.round(ratio * (state.points.length - 1))))
  const datum = state.points[index]!
  const x = state.xOf(index)
  const y = state.yOf(datum.value)

  const cross = svg.querySelector<SVGLineElement>('.dxy-cross')
  const dot = svg.querySelector<SVGCircleElement>('.dxy-dot')
  const tip = svg.querySelector<SVGGElement>('.dxy-tip')
  const rect = svg.querySelector<SVGRectElement>('.dxy-tip-rect')
  const text = svg.querySelector<SVGTextElement>('.dxy-tip-text')
  if (cross !== null) {
    cross.setAttribute('x1', String(Math.round(x)))
    cross.setAttribute('x2', String(Math.round(x)))
    cross.style.display = ''
  }
  if (dot !== null) {
    dot.setAttribute('cx', String(Math.round(x)))
    dot.setAttribute('cy', String(Math.round(y)))
    dot.style.display = ''
  }
  if (tip !== null && rect !== null && text !== null) {
    const label = tipLabel(datum)
    const boxWidth = Math.max(84, label.length * 6.2 + 16)
    const boxX = x + boxWidth + 10 <= state.W ? x + 8 : Math.max(2, x - boxWidth - 8)
    const boxY = Math.max(2, Math.min(state.H - 22, y - 26))
    rect.setAttribute('x', String(Math.round(boxX)))
    rect.setAttribute('y', String(Math.round(boxY)))
    rect.setAttribute('width', String(Math.round(boxWidth)))
    text.setAttribute('x', String(Math.round(boxX + 8)))
    text.setAttribute('y', String(Math.round(boxY + 13.5)))
    text.textContent = label
    tip.style.display = ''
  }
}

function hide(svg: SVGSVGElement): void {
  for (const selector of ['.dxy-cross', '.dxy-dot', '.dxy-tip']) {
    const node = svg.querySelector<SVGElement>(selector)
    if (node !== null) node.style.display = 'none'
  }
}

/** 绑定鼠标提示与尺寸变化重画；返回清理函数。 */
export function bindDxyChart(svg: SVGSVGElement): () => void {
  const onMove = (event: PointerEvent): void => {
    const state = states.get(svg)
    if (state === undefined) return
    showAt(svg, state, event.clientX, event.clientY)
  }
  const onLeave = (): void => { hide(svg) }
  svg.addEventListener('pointermove', onMove)
  svg.addEventListener('pointerleave', onLeave)
  let observer: ResizeObserver | undefined
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => {
      const state = states.get(svg)
      if (state !== undefined) drawDxyChart(svg, state.points)
    })
    observer.observe(svg)
  }
  return () => {
    svg.removeEventListener('pointermove', onMove)
    svg.removeEventListener('pointerleave', onLeave)
    observer?.disconnect()
  }
}
