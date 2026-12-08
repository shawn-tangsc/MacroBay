import { useEffect, useMemo, useRef } from 'react'

import type { CockpitCardText } from './cockpitText'
import { renderCockpitCard, swayNeedles, type CockpitCardRender } from './cockpitCardApply'

import artworkRaw from './assets/perp-cockpit-v13-artwork.svg?raw'
// 位图用 `?inline` 拿 data URI：构建后不再依赖相对路径，且 RGBA 原样保留（不许转 JPEG）。
import dogUrl from './assets/perp-zodiac-dog.jpg?inline'
import faceUrl from './assets/perp-flow-face.png?inline'
import needleUrl from './assets/perp-needle-cut.png?inline'
import hubUrl from './assets/perp-hub-cut.png?inline'
import ringUrl from './assets/perp-ring-v3.png?inline'
import baseUrl from './assets/perp-base-cut.png?inline'

import './cockpitCard.css'

/**
 * 合约驾驶舱卡面（2026-12-08）：**原型的 SVG 原样注入**，只把数据写进去。
 *
 * 用户硬要求样式 1:1 还原冻结版 `perp-cockpit-v13-final-2026-12-08.html`：圆心/半径/间距/字号/颜色/透明度
 * 一个都不许改，也不许重画刻度与色带。所以美术层直接是定稿那一张 SVG（`perp-cockpit-v13-artwork.svg`，
 * 从原型逐字节抽出，只把外链切图换成模块引用），组件只做三件事：
 * 1. 注入美术层；
 * 2. 按数据写文字、转指针、画价位尺与三条线（`renderCockpitCard`）；
 * 3. 指针微摆 ±1.5°（双频正弦），`prefers-reduced-motion` 下静止。
 */
export type CockpitCardProps = Readonly<{
  /** 第一阶段：定稿里的冻结值；第二阶段换成 `cockpitCardView` 的真读数。 */
  render: CockpitCardRender
  text: CockpitCardText
  asset: 'btc' | 'eth'
  onAssetChange: (asset: 'btc' | 'eth') => void
}>

/** 美术层里的外链切图换成模块 URL：一处替换，避免再拷一份 svg 进仓库。 */
const ARTWORK: string = artworkRaw
  // `replaceAll`：针切图在美术层里出现三次、铬钮两次，只换第一处就是三个破图。
  .replaceAll('{{ASSET:perp-zodiac-dog.jpg}}', dogUrl)
  .replaceAll('{{ASSET:perp-flow-face.png}}', faceUrl)
  .replaceAll('{{ASSET:perp-needle-cut.png}}', needleUrl)
  .replaceAll('{{ASSET:perp-hub-cut.png}}', hubUrl)
  .replaceAll('{{ASSET:perp-ring-v3.png}}', ringUrl)
  .replaceAll('{{ASSET:perp-base-cut.png}}', baseUrl)

export function CockpitCard(props: CockpitCardProps): React.JSX.Element {
  const host = useRef<HTMLDivElement | null>(null)

  const render = useMemo(() => props.render, [props.render])

  // 写数据：每次读数变了就重写一次（美术层是 innerHTML，React 不接管它的子节点）。
  useEffect(() => {
    const element = host.current
    if (element === null) return
    renderCockpitCard(element, render)
    bindTabs(element, props.text, props.asset, props.onAssetChange)
  }, [render, props.text, props.asset, props.onAssetChange])

  // 微摆：ref 直接改 transform，不进 React 状态——每帧重渲染整张 SVG 会掉帧。
  useEffect(() => {
    const element = host.current
    if (element === null) return
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const frame = requestAnimationFrame(function tick(now: number) {
      swayNeedles(element, {
        left: render.leftAngle, right: render.rightAngle, down: render.downAngle, up: render.upAngle
      })(now)
      animation = requestAnimationFrame(tick)
    })
    let animation = frame
    return () => { cancelAnimationFrame(animation) }
  }, [render.leftAngle, render.rightAngle, render.downAngle, render.upAngle])

  return (
    <div
      ref={host}
      className="mi-cockpit-card"
      role="group"
      aria-label={props.text.title}
      dangerouslySetInnerHTML={{ __html: ARTWORK }}
    />
  )
}

/**
 * BTC/ETH 切换：美术层里那两颗药丸就是原型的位置，给它们加上按钮语义与键盘支持
 * （原型只有 onclick，键盘到不了；这里补 role/tabindex/Enter/Space，视觉一格不动）。
 */
function bindTabs(
  root: HTMLElement,
  text: CockpitCardText,
  asset: 'btc' | 'eth',
  onAssetChange: (asset: 'btc' | 'eth') => void
): void {
  const pairs = [
    { id: 'tabB', labelId: 'tabBt', value: 'btc' as const, label: text.assetBtc },
    { id: 'tabE', labelId: 'tabEt', value: 'eth' as const, label: text.assetEth }
  ]
  for (const pair of pairs) {
    const hit = root.querySelector<SVGGElement>(`#${pair.id}`)
    if (hit === null) continue
    const active = pair.value === asset
    hit.setAttribute('role', 'button')
    hit.setAttribute('tabindex', '0')
    hit.setAttribute('aria-pressed', active ? 'true' : 'false')
    hit.setAttribute('aria-label', pair.label)
    hit.style.cursor = 'pointer'
    // 原型用同一个 pick() 改这两颗药丸的描边与填充；颜色收在美术层的类里，源码里不出现色值。
    hit.setAttribute('class', active ? 'ck-tab-on' : 'ck-tab-off')
    const label = root.querySelector<SVGTextElement>(`#${pair.labelId}`)
    if (label !== null) label.setAttribute('class', active ? 'ck-tab-text-on' : 'ck-tab-text-off')
    hit.onclick = () => { onAssetChange(pair.value) }
    hit.onkeydown = (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onAssetChange(pair.value)
    }
  }
}
