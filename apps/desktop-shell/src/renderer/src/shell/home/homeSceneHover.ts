/**
 * 首页悬停：把节点标签挪到放大后的头像下方，但不越过舞台底。
 * 抽出来是为了让引擎本体不超过文件体积门禁；行为与迁移前逐值一致。
 */
import { homeLayoutModeOf } from './homeLayout'

function hoverLabelShift(stage: HTMLElement, node: HTMLElement, on: boolean): void {
  if (!on) {
    node.style.removeProperty('--hovdy')
    return
  }
  const image = node.querySelector('img')
  const label = node.querySelector<HTMLElement>('.mbh-lbl')
  if (image === null || label === null) return
  const imageRect = image.getBoundingClientRect()
  const labelRect = label.getBoundingClientRect()
  const stageRect = stage.getBoundingClientRect()
  const portrait = homeLayoutModeOf(window.innerWidth, window.innerHeight) === 'portrait'
  const scale = portrait ? 1.42 : 1.48
  const grow = image.offsetHeight * (scale - 1)
  const need = grow / 2 + (imageRect.bottom - labelRect.top) + 4
  const room = stageRect.bottom - labelRect.bottom - 2
  node.style.setProperty('--hovdy', `${(5 + Math.max(0, Math.min(need, room))).toFixed(1)}px`)
}

export function installHoverShift(root: HTMLElement, stage: HTMLElement, signal: AbortSignal): void {
  root.addEventListener(
    'mouseover',
    (event) => {
      const target = event.target as HTMLElement | null
      const node = target?.closest<HTMLElement>('.mbh-node')
      if (node) hoverLabelShift(stage, node, true)
    },
    { signal }
  )
  root.addEventListener(
    'mouseout',
    (event) => {
      const target = event.target as HTMLElement | null
      const node = target?.closest<HTMLElement>('.mbh-node')
      if (!node) return
      const related = (event as MouseEvent).relatedTarget as Node | null
      if (related !== null && node.contains(related)) return
      hoverLabelShift(stage, node, false)
    },
    { signal }
  )
}
