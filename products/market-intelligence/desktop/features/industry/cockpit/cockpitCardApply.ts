/**
 * 卡面渲染层（2026-12-08）：把数据写进**原型原样的** SVG。
 *
 * 为什么是「写进去」而不是「用 React 重画」：用户 2026-12-08 的硬要求是**样式 1:1 还原**
 * `perp-cockpit-v13-final-2026-12-08.html`（冻结版），不许改圆心/半径/间距/字号/颜色/透明度，也不许重画刻度与色带。
 * 用 React 重画就等于让实现方重做一遍对齐，那一定会偏；所以美术层原样保留（`perp-cockpit-v13-artwork.svg`），
 * 这里只做原型那段脚本做的事：按 id 写文字、转指针、画价位尺与三条线。
 *
 * 坐标与公式**逐字来自原型**（同 X0/X1/RAIL、同字号、同颜色类），所以只要喂同一批数，画出来就同一张图。
 * 颜色不在这里写十六进制：它们住在美术层的 `<style>` 里（`.ck-*`），这里只引类名。
 */
export type CockpitCardFlagKey = 'band' | 'price' | 'overhead'

export type CockpitCardRender = Readonly<{
  obs: string
  fund: string
  fundNegative: boolean
  lv1: string
  lv2: string
  rv1: string
  rv2: string
  mv1: string
  mv2: string
  hasLiquidation: boolean
  /** 左/右两只小表的针角（度，0 = 正上方）。 */
  leftAngle: number | null
  rightAngle: number | null
  /** 中表双针：`down` 朝左（下方带）、`up` 朝右（头顶墙）。 */
  downAngle: number | null
  upAngle: number | null
  ratios: Readonly<{ topAccounts: string; allAccounts: string; topPositions: string }>
  /** 静态标签（全部走 i18n；美术层只留几何与位置）。 */
  labels: Readonly<{
    title: string
    flow: string
    risk: string
    remaining: string
    funding: string
    ratios: string
    legendTopAccounts: string
    legendAllAccounts: string
    legendTopPositions: string
  }>
  /** 三条线的序列与值域：值域与网格来自原型（固定 v0/v1 + grid），不按数据自适应。 */
  series: Readonly<{
    topPositions: readonly number[]
    topAccounts: readonly number[]
    allAccounts: readonly number[]
    v0: number
    v1: number
    grid: readonly number[]
  }> | null
  rail: Readonly<{
    minimum: number
    maximum: number
    tickFrom: number
    tickTo: number
    step: number
    flags: readonly Readonly<{ key: CockpitCardFlagKey; price: number }>[]
  }> | null
}>

/** 原型里的绘图常量（全部照抄：`X0/X1/RAIL`、三条线的 `Y0/Y1`）。 */
const RAIL = Object.freeze({ x0: 60, x1: 950, y: 310 })
const RATIOS = Object.freeze({ x0: 764, x1: 980, y0: 122, y1: 290 })
const NEEDLE_PIVOT = Object.freeze({ x: 481, y: 330 })
const LEFT_PIVOT_Y = 327

const FLAG_CLASS: Readonly<Record<CockpitCardFlagKey, string>> = Object.freeze({
  band: 'ck-amber',
  price: 'ck-red',
  overhead: 'ck-cyan'
})

export function renderCockpitCard(root: HTMLElement, render: CockpitCardRender): void {
  const text = (id: string, value: string, className?: string): void => {
    const element = root.querySelector<SVGTextElement>(`#${id}`)
    if (element === null) return
    element.textContent = value
    if (className !== undefined) element.setAttribute('class', className)
  }

  text('lblTitle', render.labels.title)
  text('lblFlow', render.labels.flow)
  text('lblRisk', render.labels.risk)
  text('lblRemain', render.labels.remaining)
  text('lblFunding', render.labels.funding)
  text('lblRatio', render.labels.ratios)
  text('obsLine', render.obs)
  text('fundVal', render.fund, `ck-mono ${render.fundNegative ? 'ck-fill-red' : 'ck-fill-green'}`)
  text('lv1', render.lv1, 'ck-mono ck-strong')
  text('lv2', render.lv2, 'ck-muted')
  text('rv1', render.rv1, 'ck-mono ck-strong')
  text('rv2', render.rv2, 'ck-muted')
  text('mv1', render.mv1, `ck-mono ${render.hasLiquidation ? 'ck-fill-green' : 'ck-muted'}`)
  text('mv2', render.mv2, `ck-mono ${render.hasLiquidation ? 'ck-fill-red' : 'ck-muted'}`)

  // 指针：没有读数就整根藏起来（原型用 style.display 控制中表；左右两表没有读数时同样不画）。
  setNeedle(root, 'f_rot', render.leftAngle, LEFT_PIVOT_Y)
  setNeedle(root, 'o_rot', render.rightAngle, LEFT_PIVOT_Y)
  setNeedle(root, 'c_rot1', render.hasLiquidation ? render.downAngle : null, NEEDLE_PIVOT.y)
  setNeedle(root, 'c_rot2', render.hasLiquidation ? render.upAngle : null, NEEDLE_PIVOT.y)
  for (const id of ['f_needleG', 'o_needleG'] as const) {
    const group = root.querySelector<SVGGElement>(`#${id}`)
    if (group !== null) group.style.display = render.leftAngle === null && render.rightAngle === null ? 'none' : ''
  }
  for (const id of ['c_needleG', 'c_needleG2'] as const) {
    const group = root.querySelector<SVGGElement>(`#${id}`)
    if (group !== null) group.style.display = render.hasLiquidation ? '' : 'none'
  }

  const legend = root.querySelector<SVGTextElement>('#rleg')
  if (legend !== null) {
    legend.innerHTML = [
      `<tspan class="ck-fill-cyan">${render.ratios.topAccounts}</tspan>`,
      `<tspan class="ck-muted"> ${escapeText(render.labels.legendTopAccounts)} </tspan>`,
      `<tspan class="ck-strong">${render.ratios.allAccounts}</tspan>`,
      `<tspan class="ck-muted"> ${escapeText(render.labels.legendAllAccounts)} </tspan>`,
      `<tspan class="ck-strong">${render.ratios.topPositions}</tspan>`,
      `<tspan class="ck-muted"> ${escapeText(render.labels.legendTopPositions)}</tspan>`
    ].join('')
  }

  drawRatios(root, render.series)
  drawRail(root, render.rail)
}

/** 文案进 innerHTML 之前转义：产品文案里出现 `<` 的可能性虽小，但一旦出现就是坏掉的 SVG。 */
function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 指针：`rotate(角度 圆心)`，与原型同一写法（`translate(...)` 已在美术层里）。 */
function setNeedle(root: HTMLElement, id: string, angle: number | null, pivotY: number): void {
  const element = root.querySelector<SVGGElement>(`#${id}`)
  if (element === null) return
  element.setAttribute('transform', `translate(481,${pivotY}) rotate(${(angle ?? 0).toFixed(2)})`)
}

/** 三条多空比：原型的 `drawLS`，坐标与线宽逐字照抄；缺数据就清空（不画空坐标）。 */
function drawRatios(root: HTMLElement, series: CockpitCardRender['series']): void {
  const host = root.querySelector<SVGGElement>('#lsChart')
  if (host === null) return
  if (series === null) { host.innerHTML = ''; return }
  const { x0, x1, y0, y1 } = RATIOS
  const span = series.v1 - series.v0
  if (!(span > 0)) { host.innerHTML = ''; return }
  const y = (value: number): number => y1 - ((value - series.v0) / span) * (y1 - y0)
  const path = (values: readonly number[], className: string, width: number, opacity: number): string => {
    const d = values
      .map((value, index) => `${index === 0 ? 'M' : 'L'}${(x0 + (index / Math.max(1, values.length - 1)) * (x1 - x0)).toFixed(1)} ${y(value).toFixed(1)}`)
      .join(' ')
    return `<path d="${d}" class="${className}" stroke-width="${width}" opacity="${opacity}"/>`
  }
  const grid = series.grid
    .map((value) => `<line x1="${x0}" y1="${y(value).toFixed(1)}" x2="${x1}" y2="${y(value).toFixed(1)}" class="ck-grid" stroke-width="1" opacity=".6"/>`)
    .join('')
  // 三笔的顺序与颜色照定稿：T（大户账户）青、A（全账户）灰 .6、P（大户持仓）灰 .35。
  host.innerHTML = grid
    + path(series.topAccounts, 'ck-cyan', 1.3, 0.9)
    + path(series.allAccounts, 'ck-line-2', 1.1, 0.6)
    + path(series.topPositions, 'ck-line-2', 0.9, 0.35)
    + `<circle cx="${x1}" cy="${y(series.topAccounts.at(-1) ?? series.v0).toFixed(1)}" r="2.2" class="ck-fill-cyan"/>`
}

/** 价位尺：原型的 `drawRail`，含轨道、刻度数字、三面旗（旗宽 50、旗顶在 RAIL−30）。 */
function drawRail(root: HTMLElement, rail: CockpitCardRender['rail']): void {
  const host = root.querySelector<SVGGElement>('#bandB')
  if (host === null) return
  if (rail === null) { host.innerHTML = ''; return }
  const { x0, x1, y } = RAIL
  const span = rail.maximum - rail.minimum
  if (!(span > 0)) { host.innerHTML = ''; return }
  const at = (price: number): number => x0 + ((price - rail.minimum) / span) * (x1 - x0)
  const parts: string[] = [
    `<rect x="${x0 - 12}" y="${y - 2.5}" width="${x1 - x0 + 24}" height="5" rx="2.5" class="ck-fill-track ck-track" stroke-width="1"/>`,
    `<circle cx="${x0 - 12}" cy="${y}" r="3.6" class="ck-fill-knob ck-knob" stroke-width="1.2"/>`
  ]
  if (rail.step > 0) {
    for (let price = rail.tickFrom; price <= rail.tickTo + 1e-6; price += rail.step) {
      const x = at(price)
      parts.push(`<line x1="${x.toFixed(1)}" y1="${y + 4}" x2="${x.toFixed(1)}" y2="${y + 7}" class="ck-rail-cyan" stroke-width="1" opacity=".3"/>`)
      parts.push(`<text x="${x.toFixed(1)}" y="${y + 18}" text-anchor="middle" class="ck-mono ck-muted" font-size="7.5">${Math.round(price).toLocaleString('en-US')}</text>`)
    }
  }
  for (const flag of rail.flags) {
    const x = at(flag.price)
    const className = FLAG_CLASS[flag.key]
    const label = Math.round(flag.price).toLocaleString('en-US')
    parts.push(`<line x1="${x.toFixed(1)}" y1="${y - 18}" x2="${x.toFixed(1)}" y2="${y - 2}" class="${className}" stroke-width="1" opacity=".45"/>`)
    parts.push(`<rect x="${(x - 25).toFixed(1)}" y="${y - 30}" width="50" height="12" rx="2" class="ck-fill-knob ${className}" stroke-width="1"/>`)
    parts.push(`<text x="${x.toFixed(1)}" y="${y - 21.2}" text-anchor="middle" class="ck-mono ck-fill-${flag.key === 'band' ? 'amber' : flag.key === 'price' ? 'red' : 'cyan'}" font-size="7.5">${label}</text>`)
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y}" r="5" class="ck-fill-${flag.key === 'band' ? 'amber' : flag.key === 'price' ? 'red' : 'cyan'}" opacity=".16"/>`)
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y}" r="2.4" class="ck-fill-${flag.key === 'band' ? 'amber' : flag.key === 'price' ? 'red' : 'cyan'}"/>`)
  }
  host.innerHTML = parts.join('')
}

/** 微摆：原型同一组频率与幅度（±1.5° 内），`reduced` 时一次都不调。 */
export function swayNeedles(
  root: HTMLElement,
  targets: Readonly<{ left: number | null; right: number | null; down: number | null; up: number | null }>
): (nowMs: number) => void {
  const start = 0
  return (nowMs: number): void => {
    const t = (nowMs - start) / 1000
    const wobble = (phase: number): number => Math.sin(t * 2.4 + phase) * 1.05 + Math.sin(t * 7 + phase * 2.3) * 0.45
    const apply = (id: string, angle: number | null, phase: number, pivotY: number): void => {
      if (angle === null) return
      const element = root.querySelector<SVGGElement>(`#${id}`)
      if (element === null) return
      element.setAttribute('transform', `translate(481,${pivotY}) rotate(${(angle + wobble(phase)).toFixed(2)})`)
    }
    apply('f_rot', targets.left, 0.9, LEFT_PIVOT_Y)
    apply('o_rot', targets.right, 1.4, LEFT_PIVOT_Y)
    apply('c_rot1', targets.down, 2.2, NEEDLE_PIVOT.y)
    apply('c_rot2', targets.up, 3.1, NEEDLE_PIVOT.y)
  }
}
