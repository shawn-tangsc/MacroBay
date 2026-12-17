/**
 * 首页舞台的图数据：簇光、卫星、氛围粒子、连线（中枢辐射、对外通道、岗位网格）。
 *
 * 照设计稿 `buildDense` 转写。位置全部来自节点当前的坐标，**不另存一份布局**：
 * 节点怎么摆，图就怎么连——两份坐标是这类页面最容易漂的地方。
 */
import type { SceneGraph, ScenePoint } from './homeScenePaint'
import { ambientColorAt } from './homeScenePaint'
import type { SceneNode } from './homeSceneNodes'
import type { ResolvedHomeScreen } from './homeScreenText'

export type GraphInput = Readonly<{
  nodes: readonly SceneNode[]
  width: number
  height: number
  screen: ResolvedHomeScreen
  random: () => number
}>

const pointOf = (nodes: readonly SceneNode[], kind: 'lead' | 'external', width: number, height: number): ScenePoint => {
  const node = nodes.find((entry) => entry.kind === kind)
  return { x: node?.x ?? width / 2, y: node?.y ?? height / 2 }
}

export function buildSceneGraph(input: GraphInput): SceneGraph {
  const { nodes, width, height, screen, random } = input
  const chief = pointOf(nodes, 'lead', width, height)
  const master = pointOf(nodes, 'external', width, height)
  const byId = (id: string | undefined): SceneNode | undefined =>
    id === undefined ? undefined : nodes.find((node) => node.role.id === id)

  const graph: SceneGraph = {
    width,
    height,
    chief,
    master,
    blobs: [
      { kind: 'chief', x: chief.x, y: chief.y, r: 160, color: 'rgba(61,255,240,0.16)' },
      { kind: 'master', x: master.x, y: master.y, r: 130, color: 'rgba(255,211,107,0.14)' },
      { kind: null, bx: width * 0.18, by: height * 0.28, x: width * 0.18, y: height * 0.28, r: 110, color: 'rgba(255,79,216,0.10)' },
      { kind: null, bx: width * 0.55, by: height * 0.62, x: width * 0.55, y: height * 0.62, r: 120, color: 'rgba(124,255,107,0.09)' },
      { kind: null, bx: width * 0.28, by: height * 0.7, x: width * 0.28, y: height * 0.7, r: 90, color: 'rgba(139,107,255,0.10)' },
      { kind: null, bx: width * 0.72, by: height * 0.22, x: width * 0.72, y: height * 0.22, r: 95, color: 'rgba(74,163,255,0.10)' }
    ],
    ambience: [],
    satellites: [],
    edges: [],
    particles: [],
    channelPulse: 0
  }

  // 卫星：中枢 34 枚、对外频道 26 枚、每个在岗岗位 14 枚（设计稿同一组数）。
  for (const hub of nodes.filter((node) => node.role.status !== 'offline')) {
    const count = hub.kind === 'lead' ? 34 : hub.kind === 'external' ? 26 : 14
    for (let index = 0; index < count; index += 1) {
      graph.satellites.push({
        hub: hub.role.id,
        angle: (index / count) * Math.PI * 2 + random() * 0.3,
        radius: (hub.kind === 'lead' ? 48 : 36) + (index % 5) * 12 + random() * 10,
        kind: index % 3,
        phase: random() * 6,
        color: hub.role.accent
      })
    }
  }
  // 空白处的自由微节点：不连任何中枢。
  for (let index = 0; index < 90; index += 1) {
    graph.satellites.push({
      hub: 'free',
      free: true,
      fx: random(),
      fy: random(),
      angle: random() * 6.28,
      radius: 0,
      kind: index % 3,
      phase: random() * 6,
      color: ambientColorAt(index)
    })
  }

  for (let index = 0; index < 260; index += 1) {
    graph.ambience.push({
      x: random() * width,
      y: random() * height,
      vx: (random() - 0.5) * 0.35,
      vy: (random() - 0.5) * 0.35,
      r: 1 + random() * 2.2,
      color: ambientColorAt(index),
      alpha: 0.12 + random() * 0.4
    })
  }

  const chiefNode = nodes.find((node) => node.kind === 'lead')
  // 没有中枢时不画主干边（真实模式允许名册缺席中枢；不崩、不编占位）。
  if (chiefNode !== undefined) {
    for (const node of nodes) {
      if (node.kind !== 'member' || node.role.status === 'offline') continue
      graph.edges.push({
        aId: chiefNode.role.id,
        bId: node.role.id,
        x1: chief.x,
        y1: chief.y,
        x2: node.x,
        y2: node.y,
        hot: false,
        type: 'spoke',
        color: node.role.accent
      })
    }
  }

  const masterNode = nodes.find((node) => node.kind === 'external')
  if (chiefNode !== undefined && masterNode !== undefined) {
    graph.edges.push({
      aId: chiefNode.role.id,
      bId: masterNode.role.id,
      x1: chief.x,
      y1: chief.y,
      x2: master.x,
      y2: master.y,
      hot: false,
      type: 'spine',
      soft: true,
      color: '#ffd36b'
    })
    for (const linkId of screen.externalLinks ?? []) {
      const linked = byId(linkId)
      if (linked === undefined) continue
      graph.edges.push({
        aId: masterNode.role.id,
        bId: linked.role.id,
        x1: master.x,
        y1: master.y,
        x2: linked.x,
        y2: linked.y,
        hot: false,
        type: 'channel',
        soft: true,
        color: '#ffd36b'
      })
    }
  }

  const online = nodes.filter((node) => node.role.status !== 'offline')
  for (let i = 0; i < online.length; i += 1) {
    for (let j = i + 1; j < online.length; j += 1) {
      const a = online[i]
      const b = online[j]
      if (a === undefined || b === undefined) continue
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      if (distance < 220) {
        graph.edges.push({
          aId: a.role.id,
          bId: b.role.id,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          hot: false,
          type: 'mesh',
          soft: true,
          color: 'rgba(120,90,255,0.22)'
        })
      } else if (distance < 320 && random() < 0.35) {
        graph.edges.push({
          aId: a.role.id,
          bId: b.role.id,
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          hot: false,
          type: 'cross',
          soft: true,
          color: 'rgba(61,255,240,0.12)'
        })
      }
    }
  }

  return graph
}

/** 每帧把图的端点跟到节点当前坐标（节点在自旋，图不许落后一帧）。 */
export function syncGraphPositions(graph: SceneGraph, nodes: readonly SceneNode[]): void {
  const chiefNode = nodes.find((node) => node.kind === 'lead')
  const masterNode = nodes.find((node) => node.kind === 'external')
  if (chiefNode !== undefined) {
    graph.chief.x = chiefNode.x
    graph.chief.y = chiefNode.y
  }
  if (masterNode !== undefined) {
    graph.master.x = masterNode.x
    graph.master.y = masterNode.y
  }
  for (const edge of graph.edges) {
    const a = edge.aId === undefined ? undefined : nodes.find((node) => node.role.id === edge.aId)
    const b = edge.bId === undefined ? undefined : nodes.find((node) => node.role.id === edge.bId)
    if (a !== undefined) {
      edge.x1 = a.x
      edge.y1 = a.y
    }
    if (b !== undefined) {
      edge.x2 = b.x
      edge.y2 = b.y
    }
  }
}

/** 簇光每帧跟着自己的锚点（中枢/对外频道跟节点，固定的那几个按自旋角转）。 */
export function syncGraphBlobs(graph: SceneGraph, rotCX: number, rotCY: number, spinAngle: number): void {
  const cos = Math.cos(spinAngle)
  const sin = Math.sin(spinAngle)
  for (const blob of graph.blobs) {
    if (blob.kind === 'chief') {
      blob.x = graph.chief.x
      blob.y = graph.chief.y
    } else if (blob.kind === 'master') {
      blob.x = graph.master.x
      blob.y = graph.master.y
    } else if (blob.bx !== undefined && blob.by !== undefined) {
      const dx = blob.bx - rotCX
      const dy = blob.by - rotCY
      blob.x = rotCX + dx * cos - dy * sin
      blob.y = rotCY + dx * sin + dy * cos
    }
  }
}
