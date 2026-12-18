import { useLayoutEffect, useRef } from 'react'

import type { CockpitCardView } from '@capabilities/derivatives/ui'
import type { CockpitDrawerText } from '@capabilities/derivatives/ui'

import flowRaw from './assets/perp-cockpit-dial-flow.svg?raw'
import riskRaw from './assets/perp-cockpit-dial-risk.svg?raw'
import remainRaw from './assets/perp-cockpit-dial-remain.svg?raw'
import faceUrl from './assets/perp-flow-face.png?inline'
import needleUrl from './assets/perp-needle-cut.png?inline'
import needleGreenUrl from './assets/perp-needle-green.png?inline'
import needleRedUrl from './assets/perp-needle-red.png?inline'
import hubUrl from './assets/perp-hub-cut.png?inline'
import ringUrl from './assets/perp-ring-v3.png?inline'
import baseUrl from './assets/perp-base-cut.png?inline'

/**
 * 抽屉第 ① 段：三只表放大（2026-12-09）。
 *
 * **读数与卡面同源**：只吃 `cockpitCardView` 的结果，本文件不取序列、不判 available、不自己乘除。
 *
 * **表体与卡面同源**：三只表的表体不是重画，而是把卡面美术层 `perp-cockpit-v13-artwork.svg`
 * 里那三段 `<g>` 逐字节抽成三个文件（`perp-cockpit-dial-flow/risk/remain.svg`），坐标系原样保留，
 * 这里只做两件事：按抽屉尺寸缩放到容器里、按读数写针角。这样刻度、色带、金属环、轴盖与卡面
 * 一笔不差；未接时表体照旧完整，只把针藏起来（空弧会被读成「量程 0 到 0」，一根停住的针等于给了一个数）。
 */
const ASSET_REPLACEMENTS: Readonly<Record<string, string>> = Object.freeze({
  '{{ASSET:perp-flow-face.png}}': faceUrl,
  '{{ASSET:perp-needle-cut.png}}': needleUrl,
  '{{ASSET:perp-needle-green.png}}': needleGreenUrl,
  '{{ASSET:perp-needle-red.png}}': needleRedUrl,
  '{{ASSET:perp-hub-cut.png}}': hubUrl,
  '{{ASSET:perp-ring-v3.png}}': ringUrl,
  '{{ASSET:perp-base-cut.png}}': baseUrl
})

function withAssets(raw: string): string {
  let out = raw
  for (const [placeholder, url] of Object.entries(ASSET_REPLACEMENTS)) out = out.replaceAll(placeholder, url)
  return out
}

/**
 * `__html` 必须是模块级常量对象：每次渲染新建一个对象，React 会当成「内容变了」重设整段
 * innerHTML，真机上就是闪一下（卡面 2026-12-08 踩过同一条）。
 */
const ARTWORK_HTML = Object.freeze({
  flow: Object.freeze({ __html: withAssets(flowRaw) }),
  risk: Object.freeze({ __html: withAssets(riskRaw) }),
  remain: Object.freeze({ __html: withAssets(remainRaw) })
})

/**
 * 三种表体各自的画布尺寸。
 *
 * 中央「Ø150」指**弧**的直径，不是金属环外缘：中表弧半径在美术层里是 232、外面还套着
 * `midDial scale(0.40)` → 卡面坐标 92.8px；抽出的 viewBox 宽 284。要让弧半径落在 75px
 * （Ø150），画布宽 = 284 × 75 / 92.8 ≈ 230。两侧用同一张半圆表体，按列宽给 200。
 * 三个数都从美术层推出来，不目测。
 */
const SURFACE = Object.freeze({
  flow: Object.freeze({ width: 200, height: 154 }),
  risk: Object.freeze({ width: 230, height: 230 }),
  remain: Object.freeze({ width: 200, height: 154 })
})

/** 一根针：写 `transform` 的那一层 + 没有读数时要整组藏起来的父层。 */
type Needle = Readonly<{
  /** 写 `rotate()` 的那个 `<g>`，坐标原地保留（美术层的 `translate(…, …)` 也在里面）。 */
  id: string
  /** 针的父组：藏针时连针图一起不显示。 */
  group: string
  angle: number | null
  pivotX: number
  pivotY: number
}>

const FLOW_NEEDLE = (angle: number | null): readonly Needle[] => [
  { id: 'f_rot', group: 'f_needleG', angle, pivotX: 481, pivotY: 327 }
]
const REMAIN_NEEDLE = (angle: number | null): readonly Needle[] => [
  { id: 'o_rot', group: 'o_needleG', angle, pivotX: 481, pivotY: 327 }
]
const RISK_NEEDLES = (down: number | null, up: number | null): readonly Needle[] => [
  { id: 'c_rot1', group: 'c_needleG', angle: down, pivotX: 481, pivotY: 330 },
  { id: 'c_rot2', group: 'c_needleG2', angle: up, pivotX: 481, pivotY: 330 }
]

/** 百分比读数：与卡面同一个 `toFixed(2)` 口径，正负都带符号。 */
function pct(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return ''
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}%`
}

function money(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return ''
  return `$${(value / 1e9).toFixed(2)}B`
}

export function CockpitDrawerDials({ view, text }: Readonly<{
  view: CockpitCardView
  text: CockpitDrawerText
}>): React.JSX.Element {
  const left = view.left.change24hPct === undefined ? text.notConnected : pct(view.left.change24hPct)
  const right = view.right.notionalUsd === undefined ? text.notConnected : money(view.right.notionalUsd)
  const riskParts = [
    view.center.downPct === undefined ? '' : pct(-view.center.downPct),
    view.center.upPct === undefined ? '' : pct(view.center.upPct)
  ].filter((part) => part !== '')
  const risk = view.center.hasLiquidation && riskParts.length > 0 ? riskParts.join(' / ') : text.notConnected
  return (
    <div className="mi-cockpit-drawer__dials">
      <Dial slot="flow" label={text.dialFlow} caption={left} needles={FLOW_NEEDLE(view.left.angleDeg)} />
      <Dial slot="risk" label={text.dialRisk} caption={risk}
        /* 量程（2026-12-10）：按当天两侧距离自适应，写在表下。表盘刻度环是美术层（没有可改的数字），
           读者要知道「顶到端点是不是真到端」，就得看见这一次用的是哪个量程。
           未接时只写一行「未接」：没有数就不许挂量程（用户 2026-12-14：「未接」下面还写 ±2% 是矛盾的）。 */
        {...(view.center.hasLiquidation
          ? {
              rangePct: view.center.rangePct,
              rangeLabel: text.dialRange.replace('{value}', String(view.center.rangePct))
            }
          : {})}
        needles={RISK_NEEDLES(view.center.downAngle, view.center.upAngle)} />
      <Dial slot="remain" label={text.dialRemaining} caption={right} needles={REMAIN_NEEDLE(view.right.angleDeg)} />
    </div>
  )
}

/**
 * 一只表：表体是卡面美术层那一段（原样注入），针角按读数写。
 *
 * 没有读数（`angleDeg` 为 null）时**只藏针，不藏表体**：读者仍要看到「这一只是什么表、量程在哪」，
 * 读数那一行写「未接」；空框会被读成「这张表还没做」，而一个停在 0 的针会被读成一个读数。
 */
function Dial({ slot, label, caption, needles, rangePct, rangeLabel }: Readonly<{
  slot: 'flow' | 'risk' | 'remain'
  label: string
  caption: string
  /** 这只表这一次用的量程（目前只有中表有：两侧对称，按数据自适应）。 */
  rangePct?: number
  /** 量程那句话（键已解析）；与 `rangePct` 一起出现。 */
  rangeLabel?: string
  needles: readonly Needle[]
}>): React.JSX.Element {
  const host = useRef<HTMLDivElement | null>(null)
  const signature = needles.map((needle) => `${needle.id}:${needle.angle ?? 'none'}`).join('|')

  useLayoutEffect(() => {
    const root = host.current
    if (root === null) return
    for (const needle of needles) {
      const group = root.querySelector<SVGGElement>(`#${needle.group}`)
      if (group !== null) group.style.display = needle.angle === null ? 'none' : ''
      const element = root.querySelector<SVGGElement>(`#${needle.id}`)
      if (element === null) continue
      if (needle.angle === null) continue
      const angle = Math.max(-135, Math.min(135, needle.angle))
      element.setAttribute('transform', `translate(${needle.pivotX},${needle.pivotY}) rotate(${angle.toFixed(2)})`)
    }
  }, [signature, needles])

  return (
    <figure className="mi-cockpit-drawer__dial" data-cockpit-dial={slot}>
      <div
        className="mi-cockpit-drawer__dial-art"
        ref={host}
        data-dial-body={slot}
        style={{ width: SURFACE[slot].width, height: SURFACE[slot].height }}
        dangerouslySetInnerHTML={ARTWORK_HTML[slot]}
      />
      <figcaption className="mi-cockpit-drawer__dial-caption">
        <span className="mi-cockpit-drawer__dial-label">{label}</span>
        <span className="mi-cockpit-drawer__dial-value" data-dial-value={label}>{caption}</span>
        {rangePct === undefined || rangeLabel === undefined ? null : (
          <span className="mi-cockpit-drawer__dial-range" data-dial-range={rangePct}>{rangeLabel}</span>
        )}
      </figcaption>
    </figure>
  )
}
