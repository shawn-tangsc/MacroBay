/**
 * 首页舞台的 canvas 绘制：簇光、氛围粒子、连线、卫星、光晕、任务包光点。
 *
 * 逐段照设计稿 `app.js` 的 `draw` / `drawGlow` / `updateParticles` 转写，颜色与参数原样保留。
 * 这里只读状态、画像素，不改节点位置，也不发事件。
 */

export type ScenePoint = { x: number; y: number }

export type SceneBlob = { kind: 'chief' | 'master' | null; bx?: number; by?: number; x: number; y: number; r: number; color: string }

export type SceneAmbience = {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  color: string
  alpha: number
}

export type SceneSatellite = {
  hub: string
  free?: boolean
  fx?: number
  fy?: number
  angle: number
  radius: number
  kind: number
  phase: number
  color: string
  x?: number
  y?: number
}

export type SceneEdge = {
  aId?: string
  bId?: string
  x1: number
  y1: number
  x2: number
  y2: number
  hot: boolean
  soft?: boolean
  type: 'spoke' | 'spine' | 'channel' | 'mesh' | 'cross'
  color: string
  temp?: boolean
  /** 装饰跳飞的包与虚线共用同一个贝塞尔控制点（真实边不带，沿用既有推导）。 */
  control?: ScenePoint
  /** 无标签装饰跳飞期间的临时边；真实流程接管 / 减少动态 / 销毁时按这个标记清掉。 */
  decor?: boolean
}

export type SceneParticle = { edge: SceneEdge; t: number; speed: number; color: string; x: number; y: number }

export type SceneGraph = {
  width: number
  height: number
  chief: ScenePoint
  master: ScenePoint
  blobs: SceneBlob[]
  ambience: SceneAmbience[]
  satellites: SceneSatellite[]
  edges: SceneEdge[]
  particles: SceneParticle[]
  channelPulse: number
}

const PALETTE = ['#3dfff0', '#ff4fd8', '#8b6bff', '#7cff6b', '#4aa3ff'] as const
const AMBIENT_PALETTE = ['#3dfff0', '#ff4fd8', '#8b6bff', '#7cff6b', '#4aa3ff', '#ffd36b'] as const

export function particleColorFor(edge: SceneEdge, random: () => number): string {
  if (edge.type === 'spine' || edge.type === 'channel') return '#ffd36b'
  if (random() < 0.4) return '#3dfff0'
  return random() < 0.5 ? '#ff4fd8' : '#8b6bff'
}

export function satelliteColorAt(kind: number, fallback: string): string {
  return PALETTE[kind] ?? fallback
}

export function ambientColorAt(index: number): string {
  return AMBIENT_PALETTE[index % AMBIENT_PALETTE.length] ?? '#3dfff0'
}

function drawGlow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, t: number): void {
  const gradient = ctx.createRadialGradient(x, y, 6, x, y, r + Math.sin(t * 2) * 5)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, 'rgba(6,4,15,0)')
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.arc(x, y, r + 18, 0, Math.PI * 2)
  ctx.fill()
}

/** 一帧的画面。`ctx` 已按 devicePixelRatio 变换过，坐标是 CSS 像素。 */
export function paintScene(ctx: CanvasRenderingContext2D, graph: SceneGraph, seconds: number): void {
  const { width, height } = graph
  ctx.clearRect(0, 0, width, height)

  graph.blobs.forEach((blob, index) => {
    const radius = blob.r + Math.sin(seconds * 1.3 + index) * 8
    const gradient = ctx.createRadialGradient(blob.x, blob.y, 10, blob.x, blob.y, radius)
    gradient.addColorStop(0, blob.color)
    gradient.addColorStop(1, 'rgba(6,4,15,0)')
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.arc(blob.x, blob.y, blob.r + 20, 0, Math.PI * 2)
    ctx.fill()
  })

  for (const particle of graph.ambience) {
    particle.x += particle.vx
    particle.y += particle.vy
    if (particle.x < 0) particle.x = width
    if (particle.x > width) particle.x = 0
    if (particle.y < 0) particle.y = height
    if (particle.y > height) particle.y = 0
    ctx.globalAlpha = particle.alpha * (0.65 + 0.35 * Math.sin(seconds * 2.2 + particle.x * 0.01))
    ctx.fillStyle = particle.color
    ctx.beginPath()
    ctx.arc(particle.x, particle.y, particle.r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1

  graph.edges.forEach((edge, index) => {
    ctx.beginPath()
    const soft = edge.soft === true || edge.type === 'mesh' || edge.type === 'cross' || edge.type === 'spine' || edge.type === 'channel'
    const midX = (edge.x1 + edge.x2) / 2
    const midY = (edge.y1 + edge.y2) / 2
    let cx = midX
    let cy = midY
    if (edge.control !== undefined) {
      cx = edge.control.x
      cy = edge.control.y
    } else if (edge.type === 'spine' || edge.type === 'channel') {
      cy = midY - 28
    } else if (soft) {
      const ox = midX - graph.chief.x
      const oy = midY - graph.chief.y
      const len = Math.hypot(ox, oy) || 1
      cx = midX + (ox / len) * 22
      cy = midY + (oy / len) * 22
    } else {
      cy = midY - 8
    }
    ctx.moveTo(edge.x1, edge.y1)
    ctx.quadraticCurveTo(cx, cy, edge.x2, edge.y2)
    if (edge.hot) {
      ctx.strokeStyle = edge.type === 'spine' || edge.type === 'channel' ? 'rgba(255,211,107,0.9)' : 'rgba(61,255,240,0.75)'
      ctx.lineWidth = 2.1
      ctx.setLineDash([5, 6])
      ctx.lineDashOffset = -seconds * 52
    } else if (edge.type === 'spoke') {
      const pulse = 0.14 + 0.1 * Math.sin(seconds * 2 + index)
      ctx.strokeStyle = `rgba(140,100,255,${(0.18 + pulse).toFixed(3)})`
      ctx.lineWidth = 1.2
      ctx.setLineDash([])
    } else if (edge.type === 'spine' || edge.type === 'channel') {
      ctx.strokeStyle = 'rgba(255,211,107,0.28)'
      ctx.lineWidth = 1.3
      ctx.setLineDash([3, 8])
      ctx.lineDashOffset = -seconds * 24
    } else {
      ctx.strokeStyle = edge.type === 'cross' ? 'rgba(61,255,240,0.10)' : 'rgba(120,90,255,0.14)'
      ctx.lineWidth = 1
      ctx.setLineDash([2, 10])
      ctx.lineDashOffset = -seconds * 18
    }
    ctx.stroke()
    ctx.setLineDash([])
  })

  for (const satellite of graph.satellites) {
    let x: number
    let y: number
    if (satellite.free === true) {
      x = (satellite.fx ?? 0) * width + Math.sin(seconds * 0.3 + satellite.phase) * 18
      y = (satellite.fy ?? 0) * height + Math.cos(seconds * 0.25 + satellite.phase) * 14
    } else {
      const hub = satellite.hub === 'lead' ? graph.chief : satellite.hub === 'external' ? graph.master : null
      if (hub === null) continue
      const angle = satellite.angle + seconds * (satellite.hub === 'lead' ? 0.25 : 0.15) + Math.sin(seconds + satellite.phase) * 0.04
      x = hub.x + Math.cos(angle) * satellite.radius
      y = hub.y + Math.sin(angle) * satellite.radius
      ctx.beginPath()
      ctx.moveTo(hub.x, hub.y)
      ctx.lineTo(x, y)
      ctx.strokeStyle = 'rgba(150,130,255,0.10)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    satellite.x = x
    satellite.y = y
    ctx.beginPath()
    ctx.fillStyle = satelliteColorAt(satellite.kind, satellite.color)
    ctx.globalAlpha = 0.7
    ctx.arc(x, y, satellite.kind === 0 ? 2.5 : 1.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  }

  drawGlow(ctx, graph.chief.x, graph.chief.y, 78, 'rgba(61,255,240,0.32)', seconds)
  drawGlow(ctx, graph.master.x, graph.master.y, 68, 'rgba(255,211,107,0.28)', seconds + 1)
  if (graph.channelPulse > 0) {
    ctx.beginPath()
    ctx.strokeStyle = `rgba(255,211,107,${Math.min(0.85, graph.channelPulse).toFixed(3)})`
    ctx.lineWidth = 2
    ctx.arc(graph.master.x, graph.master.y, 78 + (1 - graph.channelPulse) * 26, 0, Math.PI * 2)
    ctx.stroke()
    graph.channelPulse -= 0.016
  }

  for (const particle of graph.particles) {
    ctx.beginPath()
    ctx.fillStyle = particle.color
    ctx.shadowColor = particle.color
    ctx.shadowBlur = 10
    ctx.arc(particle.x, particle.y, 2.4, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
  }
}

/** 连线上的任务包沿二次贝塞尔前进；到终点即移除。 */
export function advanceParticles(graph: SceneGraph): void {
  graph.particles = graph.particles.filter((particle) => {
    particle.t += particle.speed
    if (particle.t >= 1) return false
    const edge = particle.edge
    const u = 1 - particle.t
    let midX = (edge.x1 + edge.x2) / 2
    let midY = (edge.y1 + edge.y2) / 2
    if (edge.type === 'spine' || edge.type === 'channel') {
      midY -= 28
    } else if (edge.soft === true || edge.type === 'mesh' || edge.type === 'cross') {
      const ox = midX - graph.chief.x
      const oy = midY - graph.chief.y
      const len = Math.hypot(ox, oy) || 1
      midX += (ox / len) * 22
      midY += (oy / len) * 22
    } else {
      midY -= 8
    }
    particle.x = u * u * edge.x1 + 2 * u * particle.t * midX + particle.t * particle.t * edge.x2
    particle.y = u * u * edge.y1 + 2 * u * particle.t * midY + particle.t * particle.t * edge.y2
    return true
  })
}
