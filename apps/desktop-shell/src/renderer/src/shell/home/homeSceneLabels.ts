/**
 * 首页舞台的浮层避让：短标签贴在各自锚点附近，但**永不压在头像或名字上**。
 *
 * 照设计稿 `placeLabels` / `placeFloatsSafe` 转写：候选位置按半径逐圈试，评分里「出舞台」最重、
 * 「压到别人」次之；找不到干净位置就隐藏（宁可不显示，也不挡住别人的名字）。
 */
import type { HomeLayoutMode } from './homeLayout'
import type { SceneNode } from './homeSceneNodes'
import type { SceneGraph } from './homeScenePaint'

export type SceneFloat = Readonly<{
  follow?: string
  dx?: number
  dy?: number
  element: HTMLElement
}>

const RADII = [44, 60, 76, 94, 114, 136] as const

export function placeSceneLabels(input: {
  stage: HTMLElement
  nodes: readonly SceneNode[]
  floats: readonly SceneFloat[]
  graph: SceneGraph
  rotCX: number
  rotCY: number
  spinAngle: number
  mode: HomeLayoutMode
}): void {
  const { stage, nodes, floats, graph, rotCX, rotCY, spinAngle, mode } = input
  const stageRect = stage.getBoundingClientRect()
  const hit = (a: DOMRect, b: DOMRect, pad = 2): boolean =>
    !(a.right + pad <= b.left || b.right + pad <= a.left || a.bottom + pad <= b.top || b.bottom + pad <= a.top)

  // 标签一直贴在自己的头像正下方；这里只清掉上一次的微调。
  const obstacles: DOMRect[] = []
  for (const node of nodes) {
    const label = node.element.querySelector<HTMLElement>('.mbh-lbl')
    if (label !== null) label.style.marginLeft = '0px'
    const image = node.element.querySelector('img')
    if (image !== null) {
      const box = image.getBoundingClientRect()
      obstacles.push(new DOMRect(box.left - 6, box.top - 6, box.width + 12, box.height + 12))
    }
    if (label !== null) obstacles.push(label.getBoundingClientRect())
  }

  const cos = Math.cos(spinAngle)
  const sin = Math.sin(spinAngle)
  for (const float of floats) {
    const anchor = float.follow === undefined ? undefined : nodes.find((node) => node.role.id === float.follow)
    let ax = anchor?.x ?? graph.chief.x
    let ay = anchor?.y ?? graph.chief.y
    if (float.dx !== undefined || float.dy !== undefined) {
      if (mode === 'landscape') {
        ax = (anchor?.x ?? graph.chief.x) + (float.dx ?? 0)
        ay = (anchor?.y ?? graph.chief.y) + (float.dy ?? 0)
      } else if (anchor !== undefined) {
        const dx = (anchor.bx ?? anchor.x) + (float.dx ?? 0) - rotCX
        const dy = (anchor.by ?? anchor.y) + (float.dy ?? 0) - rotCY
        ax = rotCX + dx * cos - dy * sin
        ay = rotCY + dx * sin + dy * cos
      }
    }

    const width = float.element.offsetWidth
    const height = float.element.offsetHeight
    let best: { x: number; y: number; rect: DOMRect } | null = null
    let bestScore = Number.POSITIVE_INFINITY
    for (const radius of RADII) {
      for (let step = 0; step < 16; step += 1) {
        const angle = -Math.PI / 2 + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * (Math.PI / 8)
        const x = ax + Math.cos(angle) * radius
        const y = ay + Math.sin(angle) * radius
        const rect = new DOMRect(x - width / 2 + stageRect.left, y - height / 2 + stageRect.top, width, height)
        let score = radius * 0.1
        if (
          rect.left < stageRect.left + 4 ||
          rect.right > stageRect.right - 4 ||
          rect.top < stageRect.top + 4 ||
          rect.bottom > stageRect.bottom - 4
        ) {
          score += 1000
        }
        for (const obstacle of obstacles) if (hit(rect, obstacle)) score += 100
        if (score < bestScore) {
          bestScore = score
          best = { x, y, rect }
        }
      }
    }

    if (best !== null && bestScore < 100) {
      float.element.style.visibility = 'visible'
      float.element.style.left = `${best.x}px`
      float.element.style.top = `${best.y}px`
      obstacles.push(best.rect)
    } else {
      float.element.style.visibility = 'hidden'
    }
  }
}
