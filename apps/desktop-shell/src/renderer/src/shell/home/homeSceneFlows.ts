/**
 * 首页舞台的飞行辅助：任务包曲线参数（纯函数）与线性/贝塞尔飞行（DOM）。
 *
 * 装饰包沿用 `.mbh-packet` / `.mbh-dot` 的视觉，不写流程、不改节点状态；有真实工作记录标题时
 * 从该记录的席位出发、把同一标题挂到 `.mbh-lbl`，没有真实标题时不带标签。选对与曲线在这里是
 * 纯函数，供 `homeScene*` 用例直接验证，不依赖真实随机或计时器。
 */
import type { ResolvedHomeRole, ResolvedHomeTask, ResolvedRoleStatus } from './homeScreenText'
import type { SceneEdge, SceneGraph } from './homeScenePaint'

export type HomeScenePoint = Readonly<{ x: number; y: number }>

export type HomeSceneSeat = Readonly<{
  id: string
  kind: ResolvedHomeRole['kind']
  status: ResolvedRoleStatus
  x: number
  y: number
}>

export type HomeSceneDecorativeFlight = Readonly<{
  from: HomeSceneSeat
  to: HomeSceneSeat
  control: HomeScenePoint
  duration: number
  /** 真实工作记录标题；没有真实标题时不带（不显示空框/占位字）。 */
  label?: string
}>

/** 能上装饰包标签的真实来源：记录标题确实来自工作记录、且对应一个席位。 */
export type HomeSceneDecorativeSource = Readonly<{ actorId: string; label: string }>

export type HomeSceneFlightNode = Readonly<{
  role: Readonly<{ id: string; kind: ResolvedHomeRole['kind']; status: ResolvedRoleStatus }>
  x: number
  y: number
}>

/** 装饰包只在 online 席位（member / lead / external 且非 offline）之间飞；offline 不参演。 */
export function decorativeSeatsOf(nodes: readonly HomeSceneFlightNode[]): readonly HomeSceneSeat[] {
  return nodes
    .filter((node) =>
      (node.role.kind === 'member' || node.role.kind === 'lead' || node.role.kind === 'external')
      && node.role.status !== 'offline')
    .map((node) => ({
      id: node.role.id,
      kind: node.role.kind,
      status: node.role.status,
      x: node.x,
      y: node.y
    }))
}

/**
 * 从首页任务记录里取出可以上装饰包标签的来源：只用真实 `job` 文案（`jobFromRecord`），
 * 状态词兜底、空标题或无执行者的记录一律跳过。
 */
export function decorativeSourcesOf(tasks: readonly ResolvedHomeTask[]): readonly HomeSceneDecorativeSource[] {
  const sources: HomeSceneDecorativeSource[] = []
  for (const task of tasks) {
    if (task.jobFromRecord !== true) continue
    const actorId = task.actorId?.trim() ?? ''
    const label = task.job.trim()
    if (actorId === '' || label === '') continue
    sources.push({ actorId, label })
  }
  return sources
}

/**
 * 装饰包何时运行：没有真实流程、在线席位至少两个、且系统未要求减少动态。
 * 真实 flow 非空时永远让位（不装饰、不抢状态）。
 */
export function shouldRunDecorativeFlight(input: Readonly<{
  flows: readonly unknown[]
  seats: readonly HomeSceneSeat[]
  reducedMotion: boolean
}>): boolean {
  return !input.reducedMotion && input.flows.length === 0 && input.seats.length >= 2
}

/**
 * 随机挑两个不同的在线席位，给出一条带横向弯曲的控制点与时长。
 * 随机数由调用方注入（默认 `Math.random`），同输入同序列可完全复现。
 */
export function pickDecorativeFlight(
  seats: readonly HomeSceneSeat[],
  random: () => number = Math.random,
  sources: readonly HomeSceneDecorativeSource[] = []
): HomeSceneDecorativeFlight | null {
  if (seats.length < 2) return null
  const pick = (): number => Math.min(seats.length - 1, Math.max(0, Math.floor(random() * seats.length)))
  const seatById = new Map(seats.map((entry) => [entry.id, entry]))
  const eligible = sources.filter((source) => seatById.has(source.actorId))
  const source = eligible.length === 0
    ? undefined
    : eligible[Math.min(eligible.length - 1, Math.max(0, Math.floor(random() * eligible.length)))]
  const fromIndex = source === undefined
    ? pick()
    : seats.findIndex((entry) => entry.id === source.actorId)
  let toIndex = pick()
  if (toIndex === fromIndex) toIndex = (toIndex + 1) % seats.length
  const from = seats[fromIndex] as HomeSceneSeat
  const to = seats[toIndex] as HomeSceneSeat
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy) || 1
  const midX = (from.x + to.x) / 2
  const midY = (from.y + to.y) / 2
  // 垂直方向的弯曲量 22–44px，左右由随机决定；只是让包走弧线，不编码任何含义。
  const bend = (22 + random() * 22) * (random() < 0.5 ? -1 : 1)
  return {
    from,
    to,
    control: {
      x: midX + (-dy / length) * bend,
      y: midY + (dx / length) * bend
    },
    duration: 1300 + random() * 500,
    ...(source === undefined ? {} : { label: source.label })
  }
}

/** 装饰跳飞对应的临时热边：与真实流程的 hot/temp 边同形，但带 `decor` 标记便于精确移除。 */
export function decorativeEdgeOf(flight: HomeSceneDecorativeFlight): SceneEdge {
  return {
    aId: flight.from.id,
    bId: flight.to.id,
    x1: flight.from.x,
    y1: flight.from.y,
    x2: flight.to.x,
    y2: flight.to.y,
    hot: true,
    soft: true,
    temp: true,
    decor: true,
    type: flight.to.kind === 'external' ? 'spine' : 'mesh',
    color: '#3dfff0',
    control: flight.control
  }
}

/** 只移除装饰跳飞的临时边，真实流程自己的 temp 边原样保留。 */
export function withoutDecorativeEdges(edges: readonly SceneEdge[]): SceneEdge[] {
  return edges.filter((edge) => edge.decor !== true)
}

export function stripDecorativeEdges(graph: SceneGraph | null): void {
  if (graph !== null) graph.edges = withoutDecorativeEdges(graph.edges)
}

/** 图因上下线/外链变化重建时，把在飞的装饰边带进新图（节点坐标未变，飞完仍按原对象移除）。 */
export function reattachDecorativeEdges(graph: SceneGraph, carried: readonly SceneEdge[]): void {
  for (const edge of carried) {
    if (edge.decor === true) graph.edges.push(edge)
  }
}

/** 装饰包视觉：沿用 `.mbh-packet` / `.mbh-dot`；有真实标题时挂 `.mbh-lbl`，没有就不带。 */
export function spawnDecorativePacket(layer: HTMLElement, label?: string): HTMLElement {
  const packet = document.createElement('div')
  packet.className = 'mbh-packet'
  packet.dataset.decor = 'true'
  const dot = document.createElement('div')
  dot.className = 'mbh-dot'
  packet.appendChild(dot)
  const text = label?.trim() ?? ''
  if (text !== '') {
    const element = document.createElement('div')
    element.className = 'mbh-lbl'
    element.textContent = text
    packet.title = text
    packet.appendChild(element)
  }
  layer.appendChild(packet)
  return packet
}

export function clearDecorativePackets(layer: HTMLElement): void {
  for (const packet of [...layer.querySelectorAll<HTMLElement>('.mbh-packet[data-decor="true"]')]) {
    packet.remove()
  }
}

type FlightInput = Readonly<{
  element: HTMLElement
  from: HomeScenePoint
  to: HomeScenePoint
  duration: number
  /** 中途失效（销毁 / 减少动态 / 真实流程接管）时在当前帧直接收尾，不再排下一帧。 */
  isAlive?: () => boolean
  onFrame?: () => void
}>

export function flyPacket(input: FlightInput): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now()
    const frame = (now: number): void => {
      if (input.isAlive !== undefined && !input.isAlive()) {
        resolve()
        return
      }
      const progress = Math.min(1, (now - started) / input.duration)
      input.element.style.left = `${input.from.x + (input.to.x - input.from.x) * progress}px`
      input.element.style.top = `${input.from.y + (input.to.y - input.from.y) * progress}px`
      input.onFrame?.()
      if (progress < 1) requestAnimationFrame(frame)
      else resolve()
    }
    requestAnimationFrame(frame)
  })
}

export function flyBezierPacket(input: FlightInput & Readonly<{ control: HomeScenePoint }>): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now()
    const frame = (now: number): void => {
      if (input.isAlive !== undefined && !input.isAlive()) {
        resolve()
        return
      }
      const progress = Math.min(1, (now - started) / input.duration)
      const u = 1 - progress
      input.element.style.left = `${u * u * input.from.x + 2 * u * progress * input.control.x + progress * progress * input.to.x}px`
      input.element.style.top = `${u * u * input.from.y + 2 * u * progress * input.control.y + progress * progress * input.to.y}px`
      input.onFrame?.()
      if (progress < 1) requestAnimationFrame(frame)
      else resolve()
    }
    requestAnimationFrame(frame)
  })
}
