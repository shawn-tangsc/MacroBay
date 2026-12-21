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
import { shortClock } from './cockpitExtrasFormat'

export type CockpitCardFlagKey = 'band' | 'price' | 'overhead'

export type CockpitCardRender = Readonly<{
  obs: string
  /** 读数时刻：写进 `data-cockpit-trace` 的时点（用户 2026-12-11 的可解释口径）。 */
  obsAsOf?: string
  fund: string
  fundNegative: boolean
  /** 状态词不是数字：用次要色 `ck-muted`，不染正负色。 */
  fundMuted: boolean
  lv1: string
  lv1Muted: boolean
  lv2: string
  /** 副行没有数据时藏起来：未接的块只留一次「未接」，也不让美术层的示例值留在屏上。 */
  lv2Hidden: boolean
  rv1: string
  rv1Muted: boolean
  rv2: string
  rv2Hidden: boolean
  /** 副行是「增」还是「减」：颜色按增减给，不用多空色。 */
  rv2Delta: 'up' | 'down' | 'none'
  mv1: string
  mv2: string
  mv2Hidden: boolean
  hasLiquidation: boolean
  /** 左/右两只小表的针角（度，0 = 正上方）。 */
  leftAngle: number | null
  /** 左表这次用的量程（±）：三个刻度数字按它写（美术层印的 ±1.5 只是默认档）。 */
  leftRangePct?: number
  /** 现价取自库快照时的时刻句子（`数据 09:45`）：写在中表标题旁，标一次。 */
  dataAsOf?: string
  rightAngle: number | null
  /** 中表双针：`down` 朝左（下方带）、`up` 朝右（头顶墙）。 */
  downAngle: number | null
  upAngle: number | null
  ratios: Readonly<{
    topAccounts: string
    allAccounts: string
    topPositions: string
    /** 三项都不可用时整条图例只写这一个状态词（不写三项标签、不重复三次）。 */
    wholeStatus?: string
    /** 每一位是状态词还是数值：状态词用 `ck-muted`，数值才用 cyan/strong。 */
    muted: Readonly<{ topAccounts: boolean; allAccounts: boolean; topPositions: boolean }>
  }>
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
  /** 卡面曲线：持仓名义额序列（原值，美元）。 */
  rightSeries: readonly number[] | null
  /** 走势图 x 轴的首/中/末三个时刻（已按读者时区格式化）。 */
  rightSeriesLabels?: readonly string[] | null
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

/**
 * 走势图那三块的 y 分区（SVG 单位，与美术层同一个坐标系；卡按 978.5 宽铺开时 1 单位 ≈ 1px，
 * 窗口变窄整卡等比缩小，间距同比缩小）。
 *
 * 用户 2026-12-09 真机：图名「持仓走势图」被价位尺的金属轨压住一半、`48,409` 旗标又压在图名上、
 * 时间刻度与旗标挤在同一行——三块互相压。定稿的图区是 122…290（高 168），图名落在 308，
 * 正好压在轨道（307.5…312.5）上；这里把图压矮、把图名与时间刻度提到轨道之上：
 *
 *   绘图区   106 … 232   高 126（比定稿 168 压掉 25%，去掉上下多余留白）
 *   图名     基线 242    距图底 4（矩形 ≈236…244）
 *   时间刻度 基线 253    在图名下一行（矩形 ≈248…255）
 *   价位尺   顶 280 … 底 ≈330（旗标 280…292、轨 307.5…312.5、刻度数字 ≈320…330）
 *
 * 四段首尾不交叠，且价位尺离时间刻度 25（卡按 978.5 宽铺开时 25px；窄窗口整卡等比缩小，
 * 到 0.65 倍仍有 16px）。判据见 `cockpitCardFixes.test.tsx`
 * 「走势图 / 图名 / 时间刻度 / 价位尺：四段互不相交」——量的是挂载后的 SVG 属性，不是这里的常量。
 */
export const COCKPIT_CHART_LAYOUT = Object.freeze({
  plot: Object.freeze({ x0: 764, x1: 980, top: 106, bottom: 232 }),
  title: Object.freeze({ x: 764, baseline: 242 }),
  time: Object.freeze({ baseline: 253 })
})

const PLOT = COCKPIT_CHART_LAYOUT.plot
const NEEDLE_PIVOT = Object.freeze({ x: 481, y: 330 })
const LEFT_PIVOT_Y = 327

const FLAG_CLASS: Readonly<Record<CockpitCardFlagKey, string>> = Object.freeze({
  band: 'ck-amber',
  price: 'ck-red',
  overhead: 'ck-cyan'
})

/**
 * 写值分四步，**一步坏了不拖死整卡**（2026-12-09 真机：整卡停回冻结样例值）。
 *
 * 读者要的是「哪块缺就哪块写未接、其余照常」；一段坏数据把整次写值掀翻，屏幕上就只剩美术层的
 * 定稿样例数——那比缺一块更糟，因为它看起来像有数。这里把四步各自包住，返回坏掉的步骤名，
 * 由卡面写进 `data-cockpit-apply-failed`（排障用，不是屏上文案）。
 */
export function renderCockpitCard(root: HTMLElement, render: CockpitCardRender): readonly string[] {
  const failed: string[] = []
  const step = (name: string, body: () => void): void => {
    try {
      body()
    } catch {
      failed.push(name)
    }
  }
  step('labels', () => writeLabels(root, render))
  step('needles', () => writeNeedles(root, render))
  // 卡面曲线＝**持仓名义额**（用户三次要求：不要多空比三条线；多空比只留那行三个数）。
  step('oi-curve', () => drawOiCurve(root, render.rightSeries, render.rightSeriesLabels))
  step('rail', () => drawRail(root, render.rail))
  return failed
}

/** 文字槽位的写值：空串一律跳过，宁可用美术层自带的定稿文字。 */
function writeLabels(root: HTMLElement, render: CockpitCardRender): void {
  const text = (id: string, value: string, className?: string): void => {
    const element = root.querySelector<SVGTextElement>(`#${id}`)
    if (element === null) return
    // 空串不写：宁可留着美术层自带的定稿文字，也不许把标签擦空。
    if (value.trim() === '') return
    element.textContent = value
    if (className !== undefined) element.setAttribute('class', className)
  }

  // 文案缺了就不写（美术层自带定稿文字）：一次 `undefined.title` 会把整张卡写成空白，
  // 2026-12-08 真机就是这样连文字一起消失的——缺键只许少写一句，不许中断整段。
  const labels = render.labels ?? {}
  if (labels.title !== undefined) text('lblTitle', labels.title)
  if (labels.flow !== undefined) text('lblFlow', labels.flow)
  // 中表标题：用到库里旧快照时把它的时刻接在标题后面（`哪里会炸 · 数据 09:45`）。
  if (labels.risk !== undefined) {
    text('lblRisk', render.dataAsOf === undefined ? labels.risk : `${labels.risk} · ${render.dataAsOf}`)
  }
  if (labels.remaining !== undefined) text('lblRemain', labels.remaining)
  // 四块标题同一个类，字号/字重/字距/颜色只有一个来源（`ck-block-title`）。
  if (labels.funding !== undefined) text('lblFunding', labels.funding, 'ck-block-title')
  text('lblFlow', labels.flow ?? '', 'ck-block-title')
  text('lblRisk', labels.risk ?? '', 'ck-block-title')
  text('lblRemain', labels.remaining ?? '', 'ck-block-title')
  if (labels.ratios !== undefined) text('lblRatio', labels.ratios)
  text('obsLine', render.obs)
  text('fundVal', render.fund, render.fundMuted ? 'ck-mono ck-muted' : `ck-mono ${render.fundNegative ? 'ck-fill-red' : 'ck-fill-green'}`)
  text('lv1', render.lv1, render.lv1Muted ? 'ck-mono ck-muted' : 'ck-mono ck-strong')
  text('lv2', render.lv2, 'ck-muted')
  text('rv1', render.rv1, render.rv1Muted ? 'ck-mono ck-muted' : 'ck-mono ck-strong')
  text('rv2', render.rv2, render.rv2Delta === 'none' ? 'ck-muted' : `ck-mono ck-delta-${render.rv2Delta}`)
  text('mv1', render.mv1, `ck-mono ${render.hasLiquidation ? 'ck-fill-green' : 'ck-muted'}`)
  text('mv2', render.mv2, `ck-mono ${render.hasLiquidation ? 'ck-fill-red' : 'ck-muted'}`)
  // 未接时每块只出现一次：副行整行藏起来（不是写空串——空串会跳过，留下的就是美术层示例值）。
  setHidden(root, 'lv2', render.lv2Hidden)
  setHidden(root, 'rv2', render.rv2Hidden)
  setHidden(root, 'mv2', render.mv2Hidden)

  // 多空比图例：三个数与三段标签同源（数来自读数、标签来自文案表），缺标签只少一个词。
  const legend = root.querySelector<SVGTextElement>('#rleg')
  if (legend !== null) {
    legend.innerHTML = render.ratios.wholeStatus !== undefined
      ? `<tspan class="ck-muted">${escapeText(render.ratios.wholeStatus)}</tspan>`
      : [
          `<tspan class="${render.ratios.muted.topAccounts ? 'ck-muted' : 'ck-fill-cyan'}">${render.ratios.topAccounts}</tspan>`,
          `<tspan class="ck-muted"> ${escapeText(labels.legendTopAccounts ?? '')} </tspan>`,
          `<tspan class="${render.ratios.muted.allAccounts ? 'ck-muted' : 'ck-strong'}">${render.ratios.allAccounts}</tspan>`,
          `<tspan class="ck-muted"> ${escapeText(labels.legendAllAccounts ?? '')} </tspan>`,
          `<tspan class="${render.ratios.muted.topPositions ? 'ck-muted' : 'ck-strong'}">${render.ratios.topPositions}</tspan>`,
          `<tspan class="ck-muted"> ${escapeText(labels.legendTopPositions ?? '')}</tspan>`
        ].join('')
  }
}

/** 指针与「藏针」：没有读数就整根藏起来（原型用 `style.display` 控制中表）。 */
function writeNeedles(root: HTMLElement, render: CockpitCardRender): void {
  // 指针：没有读数就整根藏起来（原型用 style.display 控制中表；左右两表没有读数时同样不画）。
  setNeedle(root, 'f_rot', render.leftAngle, LEFT_PIVOT_Y)
  // 左表刻度数字跟量程走：−range / 0 / +range；写不出（无 range）就留美术层那组。
  if (render.leftRangePct !== undefined && Number.isFinite(render.leftRangePct)) {
    const range = render.leftRangePct
    const marks = (value: number): string => `${value < 0 ? '−' : value > 0 ? '+' : ''}${Math.abs(value) % 1 === 0 ? Math.abs(value).toFixed(0) : Math.abs(value).toFixed(1)}`
    const set = (id: string, value: number): void => {
      const node = root.querySelector<SVGTextElement>(`#${id}`)
      if (node !== null) node.textContent = marks(value)
    }
    set('lftMin', -range)
    set('lftMid', 0)
    set('lftMax', range)
  }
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

}

/** 藏/显一行读数：`display` 是美术层与原型都在用的控制方式，文本节点本身不被擦掉。 */
function setHidden(root: HTMLElement, id: string, hidden: boolean): void {
  const element = root.querySelector<SVGTextElement>(`#${id}`)
  if (element === null) return
  element.style.display = hidden ? 'none' : ''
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
/**
 * 卡面曲线：持仓名义额（青色线 + 渐隐面积），画在美术层原来那块图区里。
 * 缺序列就清空图区（不画空轴——空轴会被读成「持仓为零」）。
 */
function drawOiCurve(root: HTMLElement, series: readonly number[] | null, labels?: readonly string[] | null): void {
  const host = root.querySelector<SVGGElement>('#lsChart')
  if (host === null) return
  if (series === null || series.length < 2) { host.innerHTML = ''; return }
  const { x0, x1, top, bottom } = PLOT
  const low = Math.min(...series)
  const high = Math.max(...series)
  const span = high > low ? high - low : 1
  const x = (index: number): number => x0 + (index / Math.max(1, series.length - 1)) * (x1 - x0)
  const y = (value: number): number => bottom - ((value - low) / span) * (bottom - top)
  const line = series.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ')
  const area = `${line} L${x(series.length - 1).toFixed(1)} ${bottom} L${x(0).toFixed(1)} ${bottom} Z`
  // 横轴标**时间**（首/末两个），不是价位——价位刻度只属于下面的价位尺。
  /*
   * 时间刻度只标**首末两个**，格式 `12-08 20:49`（去掉年份与时区，时区在卡头写一次）。
   * 三个标签会互相压（用户 2026-12-09 真机：`2026-12-08 20:49 GMT+8` 叠成一团）。
   */
  // 去年份与时区用共享的 `shortClock`：自己再写一份正则，就会把「2026-12」印成「26-12」。
  const short = shortClock
  const timeMarks = labels === null || labels === undefined || labels.length < 2
    ? ''
    : `<text x="${x0.toFixed(1)}" y="${COCKPIT_CHART_LAYOUT.time.baseline}" class="ck-oi-time" data-cockpit-oi-time="1">${short(labels[0]!)}</text>`
      + `<text x="${x1.toFixed(1)}" y="${COCKPIT_CHART_LAYOUT.time.baseline}" text-anchor="end" class="ck-oi-time" data-cockpit-oi-time="1">${short(labels[labels.length - 1]!)}</text>`
  // 图名紧贴图下（4）、在时间刻度**之上**：用户 2026-12-09 第三次报的是图名被轨道压住，先图名后刻度。
  const title = `<text x="${COCKPIT_CHART_LAYOUT.title.x}" y="${COCKPIT_CHART_LAYOUT.title.baseline}" class="ck-oi-title" data-cockpit-oi-title="1">持仓走势图</text>`
  host.innerHTML =
    `<path d="${area}" class="ck-oi-area" data-cockpit-oi-area="1" />`
    + `<path d="${line}" class="ck-oi-line" data-cockpit-oi-curve="1" fill="none" />`
    + timeMarks
    + title
}

function drawRatios(root: HTMLElement, series: CockpitCardRender['series']): void {
  const host = root.querySelector<SVGGElement>('#lsChart')
  if (host === null) return
  if (series === null) { host.innerHTML = ''; return }
  const { x0, x1, top, bottom } = PLOT
  const span = series.v1 - series.v0
  if (!(span > 0)) { host.innerHTML = ''; return }
  const y = (value: number): number => bottom - ((value - series.v0) / span) * (bottom - top)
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
