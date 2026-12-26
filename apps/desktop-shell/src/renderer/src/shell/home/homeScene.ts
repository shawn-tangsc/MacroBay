/**
 * 首页舞台引擎：把静态快照画成一屏会动的图。
 *
 * 逐段照设计稿 `app.js` 转写（节点、密集网络、卫星、任务包、浮层、终端、悬停），只做三件事：
 * 建 DOM、算坐标、按帧改样式。它不读任何存储/网络，也不解释角色键的字面含义。
 *
 * 拆成四块，各管一件事：
 *  - `homeLayout`：槽位与自旋数学（纯函数，可单测）；
 *  - `homeSceneNodes`：节点 DOM 与状态；
 *  - `homeSceneGraph` / `homeScenePaint`：连线/卫星/粒子与绘制；
 *  - 本文件：编排（布局、每帧、任务包流程、终端、悬停、清理）。
 */
import {
  HOME_SLOT_COUNT,
  homeLayoutModeOf,
  layoutHomeNodes,
  spinPositions,
  type HomeLayoutMode
} from './homeLayout'
import { advanceParticles, paintScene, particleColorFor, type SceneGraph } from './homeScenePaint'
import { buildSceneGraph, syncGraphBlobs, syncGraphPositions } from './homeSceneGraph'
import { placeSceneLabels, type SceneFloat } from './homeSceneLabels'
import { installHoverShift } from './homeSceneHover'
import { applySceneNodePositions, createSceneNodes, setSceneNodeStatus, type SceneNodeAction } from './homeSceneNodes'
import { createSceneTerminal, type SceneTerminalLine } from './homeSceneTerminal'
import { sceneFlowSignatureOf, sceneGraphSignatureOf, terminalPatchOf } from './homeSceneUpdate'
import {
  clearDecorativePackets,
  decorativeEdgeOf,
  decorativeSeatsOf,
  flyBezierPacket,
  flyPacket,
  pickDecorativeFlight,
  reattachDecorativeEdges,
  shouldRunDecorativeFlight,
  spawnDecorativePacket,
  stripDecorativeEdges
} from './homeSceneFlows'
import type { ResolvedHomeFlow, ResolvedHomeScreen, ResolvedRoleStatus } from './homeScreenText'

export type HomeSceneText = Readonly<{
  status: Record<ResolvedRoleStatus, string>
  terminal: Readonly<{ handoff: string; recv: string; sent: string; kept: string; channel: string }>
  /** 读者可见的当前时刻（设置时区由调用方决定）。 */
  now: () => string
}>

export type HomeSceneEnvironment = Readonly<{
  root: HTMLElement
  stage: HTMLElement
  canvas: HTMLCanvasElement
  nodes: HTMLElement
  floats: HTMLElement
  packets: HTMLElement
  terminal: HTMLElement
}>

export type HomeSceneHandle = Readonly<{
  destroy: () => void
  /** 页签切回可见时重新量舞台并重排（隐藏时挂载不按 0×0 定局）。 */
  relayout: () => void
  /** 数据变化时原地更新：状态词/终端流水/流程与连线；角色结构不变就不重建（自旋角与 startedAt 不归零）。 */
  update: (screen: ResolvedHomeScreen) => void
}>

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function mountHomeScene(
  environment: HomeSceneEnvironment,
  screen: ResolvedHomeScreen,
  text: HomeSceneText,
  action?: SceneNodeAction
): HomeSceneHandle {
  const { root, stage, canvas, nodes: nodesLayer, floats: floatsLayer, packets: packetsLayer, terminal } = environment
  // 取不到 2D 上下文（无头环境/禁用 canvas）也要把节点、标签、终端画出来：这页的内容不是 canvas，
  // 只是光效。所以不在这里早退，只把「画光效」这一步跳过。
  const context = canvas.getContext('2d')

  const abort = new AbortController()
  // 座位数由构建器显式截断并记诊断；引擎里的这一句只是最后一道保险（槽位表长度 = HOME_ROLE_LIMIT）。
  const nodes = createSceneNodes(nodesLayer, screen.roles.slice(0, HOME_SLOT_COUNT), text.status, action)
  const byId = nodes.byId
  const random = (): number => Math.random()
  let currentScreen = screen
  let terminalLines = screen.terminalIntro

  let mode: HomeLayoutMode = 'landscape'
  let rotCX = 0
  let rotCY = 0
  let spinAngle = 0
  let width = 0
  let height = 0
  let destroyed = false
  let startedAt = performance.now()
  let graph: SceneGraph | null = null
  let frameHandle = 0
  /**
   * 系统「减少动态」：命中时只画一帧静态星座（头像/名字/状态/连线都在），不自旋、不飘粒子、不发任务包。
   * 全页 96s 自旋 + 脉冲没有暂停入口，这一档必须由系统设置接管；设置中途变化也要能切换。
   */
  const motionQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  let reducedMotion = motionQuery?.matches ?? false
  let flowLoopToken = 0

  const floats: SceneFloat[] = (screen.floats ?? []).map((definition) => {
    const element = document.createElement('div')
    element.className =
      definition.tone === 'hot' ? 'mbh-float is-hot' : definition.tone === 'gold' ? 'mbh-float is-gold' : 'mbh-float'
    element.textContent = definition.text
    element.style.left = '0px'
    element.style.top = '0px'
    floatsLayer.appendChild(element)
    return { follow: definition.follow, dx: definition.dx, dy: definition.dy, element }
  })

  /** 每帧：节点自旋 → 图与浮层跟上 → 写坐标。 */
  const applySpinFrame = (seconds: number): void => {
    spinAngle = spinPositions({ nodes: nodes.states, seconds, mode, rotCX, rotCY })
    applySceneNodePositions(nodes.states)
    if (graph !== null) {
      syncGraphPositions(graph, nodes.states)
      syncGraphBlobs(graph, rotCX, rotCY, spinAngle)
      placeSceneLabels({ stage, nodes: nodes.states, floats, graph, rotCX, rotCY, spinAngle })
    }
  }

  // ---- 终端 ----
  const terminalWriter = createSceneTerminal(terminal, text.now)
  const seedTerminal = (): void => {
    const lines: SceneTerminalLine[] = currentScreen.terminalIntro.map((line) => ({
      text: line.text,
      ...(line.time === undefined && line.roleColor === undefined ? {} : { ...(line.time === undefined ? {} : { time: line.time }), ...(line.roleColor === undefined ? {} : { roleColor: line.roleColor }) }),
      ...(line.routine === true ? { routine: true as const } : {}),
      ...(line.wrap === true ? { wrap: true as const } : {}),
      ...(line.parts === undefined ? {} : { parts: line.parts })
    }))
    terminalWriter.seed(lines)
  }

  // ---- 任务包 ----
  const avoidPacketLabels = (): void => {
    const packets = [...packetsLayer.querySelectorAll<HTMLElement>('.mbh-packet')]
    if (packets.length === 0) return
    const obstacles: DOMRect[] = []
    for (const node of nodes.states) {
      const image = node.element.querySelector('img')
      if (image !== null) obstacles.push(image.getBoundingClientRect())
      const label = node.element.querySelector<HTMLElement>('.mbh-lbl')
      if (label !== null) obstacles.push(label.getBoundingClientRect())
    }
    const hit = (a: DOMRect, b: DOMRect): boolean =>
      !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)
    for (const packet of packets) {
      const label = packet.querySelector<HTMLElement>('.mbh-lbl')
      if (label === null) continue
      label.style.visibility = 'visible'
      const rect = label.getBoundingClientRect()
      if (obstacles.some((obstacle) => hit(rect, obstacle))) label.style.visibility = 'hidden'
    }
  }

  const spawnPacket = (flow: ResolvedHomeFlow): HTMLElement => {
    const packet = document.createElement('div')
    packet.className =
      flow.tone === 'gold'
        ? 'mbh-packet is-gold'
        : flow.tone === 'mag'
          ? 'mbh-packet is-mag'
          : flow.tone === 'lime'
            ? 'mbh-packet is-lime'
            : 'mbh-packet'
    const dot = document.createElement('div')
    dot.className = 'mbh-dot'
    const label = document.createElement('div')
    label.className = 'mbh-lbl'
    label.textContent = flow.label
    packet.appendChild(dot)
    packet.appendChild(label)
    packetsLayer.appendChild(packet)
    return packet
  }

  const animateFlow = async (flow: ResolvedHomeFlow): Promise<void> => {
    if (graph === null) return

    if (flow.kind === 'external') {
      const master = nodes.states.find((node) => node.kind === 'external')
      if (master === undefined) return
      setSceneNodeStatus(master, 'active', text.status.active)
      graph.channelPulse = 1
      const packet = spawnPacket(flow)
      await flyPacket({
        element: packet, from: { x: master.x, y: master.y }, to: { x: master.x + 60, y: master.y - 58 },
        duration: 1200, isAlive: () => !destroyed, onFrame: avoidPacketLabels
      })
      packet.remove()
      setSceneNodeStatus(master, 'busy', text.status.busy)
      return
    }

    const from = byId(flow.from)
    const to = byId(flow.to)
    if (from === undefined || to === undefined) return
    const toIsMaster = to.kind === 'external'
    if (!toIsMaster && to.role.status === 'offline') return
    if (from.kind === 'member' && from.role.status === 'offline') return

    setSceneNodeStatus(from, 'active', text.status.active)
    setSceneNodeStatus(to, 'busy', text.status.busy)
    graph.edges.push({
      aId: from.role.id,
      bId: to.role.id,
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      hot: true,
      soft: true,
      temp: true,
      type: toIsMaster ? 'spine' : 'mesh',
      color: '#3dfff0'
    })

    const packet = spawnPacket(flow)

    const midX = (from.x + to.x) / 2
    const midY = (from.y + to.y) / 2
    if (toIsMaster) {
      await flyBezierPacket({
        element: packet, from, to, control: { x: midX, y: midY - 24 },
        duration: 1700 + random() * 600, isAlive: () => !destroyed, onFrame: avoidPacketLabels
      })
    } else {
      const ox = midX - graph.chief.x
      const oy = midY - graph.chief.y
      const len = Math.hypot(ox, oy) || 1
      await flyBezierPacket({
        element: packet, from, to, control: { x: midX + (ox / len) * 30, y: midY + (oy / len) * 30 },
        duration: 1700 + random() * 600, isAlive: () => !destroyed, onFrame: avoidPacketLabels
      })
    }
    packet.remove()
    graph.edges = graph.edges.filter((edge) => edge.temp !== true)

    if (from.kind === 'lead') setSceneNodeStatus(from, 'active', text.status.active)
    else setSceneNodeStatus(from, 'done', text.status.done)
    if (toIsMaster) {
      setSceneNodeStatus(to, 'active', text.status.active)
    } else if (flow.tone === 'lime') {
      setSceneNodeStatus(to, 'done', text.status.done)
    } else {
      const next: ResolvedRoleStatus = flow.toStatus ?? 'busy'
      setSceneNodeStatus(to, next, text.status[next])
    }
  }

  // ---- 主循环 ----
  /** 只画一帧：节点按 0 秒摆在槽位上，连线/头像/名字/状态都在，但没有自旋与粒子。 */
  const renderStillFrame = (): void => {
    applySpinFrame(0)
    if (context !== null && graph !== null) paintScene(context, graph, 0)
    avoidPacketLabels()
  }

  const stopMotion = (): void => {
    if (frameHandle !== 0) cancelAnimationFrame(frameHandle)
    frameHandle = 0
    // 让正在跑的流程循环在下一个 await 之后退出（不取消已经画出来的那一帧）。
    flowLoopToken += 1
    if (graph !== null) {
      graph.particles = []
      stripDecorativeEdges(graph)
    }
    packetsLayer.replaceChildren()
  }

  const runFlows = async (): Promise<void> => {
    const token = ++flowLoopToken
    let index = 0
    while (!destroyed && !reducedMotion && token === flowLoopToken) {
      if (currentScreen.flows.length > 0) {
        // 真实 flow 优先：装饰包立刻让位。
        clearDecorativePackets(packetsLayer)
        stripDecorativeEdges(graph)
        await animateFlow(currentScreen.flows[index % currentScreen.flows.length] as ResolvedHomeFlow)
        index += 1
      } else {
        const seats = decorativeSeatsOf(nodes.states)
        const flight = shouldRunDecorativeFlight({ flows: currentScreen.flows, seats, reducedMotion })
          ? pickDecorativeFlight(seats, random)
          : null
        if (flight !== null) {
          clearDecorativePackets(packetsLayer)
          stripDecorativeEdges(graph)
          const edge = graph === null ? undefined : decorativeEdgeOf(flight)
          if (graph !== null && edge !== undefined) graph.edges.push(edge)
          const packet = spawnDecorativePacket(packetsLayer)
          try {
            await flyBezierPacket({
              element: packet, from: flight.from, control: flight.control, to: flight.to, duration: flight.duration,
              // 中途失效（销毁 / 减少动态 / 真实流程接管）时不再排下一帧，也不改任何节点状态。
              isAlive: () => !destroyed && !reducedMotion && token === flowLoopToken,
              onFrame: avoidPacketLabels
            })
          } finally {
            packet.remove()
            if (graph !== null && edge !== undefined) {
              graph.edges = graph.edges.filter((candidate) => candidate !== edge)
            }
          }
        }
      }
      await sleep(400 + random() * 480)
    }
  }

  const startMotion = (): void => {
    if (destroyed || reducedMotion || graph === null) return
    if (frameHandle === 0) frameHandle = requestAnimationFrame(tick)
    void runFlows()
  }

  const onMotionPreferenceChange = (): void => {
    reducedMotion = motionQuery?.matches ?? false
    if (reducedMotion) {
      stopMotion()
      renderStillFrame()
      return
    }
    startMotion()
  }
  motionQuery?.addEventListener('change', onMotionPreferenceChange)

  const spawnAmbientPacket = (): void => {
    if (graph === null) return
    if (graph.particles.length > 70 || graph.edges.length === 0) return
    const edge = graph.edges[Math.floor(random() * graph.edges.length)]
    if (edge === undefined) return
    if ((edge.type === 'mesh' || edge.type === 'cross') && random() < 0.45) return
    graph.particles.push({
      edge,
      t: 0,
      speed: 0.003 + random() * 0.008,
      color: particleColorFor(edge, random),
      x: edge.x1,
      y: edge.y1
    })
  }

  const tick = (now: number): void => {
    if (destroyed || reducedMotion || graph === null) return
    const seconds = (now - startedAt) / 1000
    applySpinFrame(seconds)
    if (context !== null) paintScene(context, graph, seconds)
    advanceParticles(graph)
    avoidPacketLabels()
    if (random() < 0.28) spawnAmbientPacket()
    if (random() < 0.18) spawnAmbientPacket()
    frameHandle = requestAnimationFrame(tick)
  }

  // ---- 布局与图 ----
  const graphSignatureFor = (next: ResolvedHomeScreen): string =>
    sceneGraphSignatureOf(next, nodes.states.map((node) => ({ id: node.role.id, online: node.role.status !== 'offline' })))
  let graphSignature = ''
  let flowSignature = ''
  const rebuildGraph = (): void => {
    graph = buildSceneGraph({ nodes: nodes.states, width, height, screen: currentScreen, random })
    graph.width = width
    graph.height = height
    graphSignature = graphSignatureFor(currentScreen)
    flowSignature = sceneFlowSignatureOf(currentScreen)
  }

  /** 与设计稿同序：先按窗口判定竖屏，必要时先挂 `is-pscale` 再测量。 */
  const layout = (): void => {
    if (destroyed) return
    const bounds = stage.getBoundingClientRect()
    // hidden 页签里的舞台量到 0×0：不要按 0 定局，等可见后的 ResizeObserver / 页签激活再排。
    if (bounds.width <= 0 || bounds.height <= 0) return
    width = bounds.width
    height = bounds.height
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    context?.setTransform(ratio, 0, 0, ratio, 0, 0)

    mode = homeLayoutModeOf(window.innerWidth, window.innerHeight)
    if (mode === 'portrait') {
      const scale = Math.max(1, Math.min(width / 780, height / 579))
      if (scale > 1.001) {
        stage.style.setProperty('--ps', scale.toFixed(4))
        stage.classList.add('is-pscale')
      } else {
        stage.style.removeProperty('--ps')
        stage.classList.remove('is-pscale')
      }
    } else {
      stage.style.removeProperty('--ps')
      stage.classList.remove('is-pscale')
    }

    const applied = layoutHomeNodes({ nodes: nodes.states, width, height, mode, measure: nodes.measure })
    rotCX = applied.rotCX
    rotCY = applied.rotCY
    if (graph === null) rebuildGraph()
    else {
      graph.width = width
      graph.height = height
    }
    applySpinFrame((performance.now() - startedAt) / 1000)
    if (reducedMotion) renderStillFrame()
    else startMotion()
  }

  // ---- 悬停：把标签挪到放大后的头像下方，但不越过舞台底 ----
  installHoverShift(root, stage, abort.signal)
  window.addEventListener('resize', layout, { signal: abort.signal })
  // 系统设置中途变化也要跟着切（不能只读一次初始值）。
  motionQuery?.addEventListener('change', onMotionPreferenceChange)
  let resizeObserver: ResizeObserver | null = null
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      layout()
    })
    resizeObserver.observe(stage)
  }

  layout()
  seedTerminal()
  startedAt = performance.now()
  if (graph !== null) {
    if (reducedMotion) renderStillFrame()
    else startMotion()
  }

  const update = (next: ResolvedHomeScreen): void => {
    if (destroyed) return
    // 1) 角色状态：只改 data-status 与标签文字，节点与 startedAt 都不动。
    for (const node of nodes.states) {
      const nextRole = next.roles.find((role) => role.id === node.role.id)
      if (nextRole === undefined || nextRole.status === node.role.status) continue
      node.role = { ...node.role, status: nextRole.status }
      node.element.dataset.status = nextRole.status
      node.tag.textContent = text.status[nextRole.status]
    }
    // 2) 终端流水：同一份旧前缀上追加的新行只补画新行；重置/裁剪才重铺。
    currentScreen = next
    const nextLines = next.terminalIntro
    const patch = terminalPatchOf(terminalLines, nextLines)
    terminalLines = nextLines
    if (patch.kind === 'append') {
      terminalWriter.append(patch.lines)
    } else if (patch.kind === 'prepend') { terminalWriter.prepend(patch.lines)
    } else if (patch.kind === 'reset') {
      terminalWriter.clear()
      seedTerminal()
    }
    // 3) 角色上下线与对外连线变了才重建图；重建不动节点、自旋角与 startedAt。
    const nextGraphSignature = graphSignatureFor(next)
    if (graph !== null && nextGraphSignature !== graphSignature) {
      const carriedDecorEdges = graph.edges.filter((edge) => edge.decor === true)
      graphSignature = nextGraphSignature
      graph = buildSceneGraph({ nodes: nodes.states, width, height, screen: next, random })
      graph.width = width
      graph.height = height
      reattachDecorativeEdges(graph, carriedDecorEdges)
      if (reducedMotion) renderStillFrame()
    } else if (graph === null) {
      graphSignature = nextGraphSignature
    }
    // 4) 流程变了：重新起流程循环（自旋循环本身不重启）。
    const nextFlowSignature = sceneFlowSignatureOf(next)
    if (nextFlowSignature !== flowSignature) {
      flowSignature = nextFlowSignature
      if (graph !== null && !reducedMotion) startMotion()
    }
  }


  return Object.freeze({
    update,
    relayout: () => {
      layout()
    },
    destroy: () => {
      destroyed = true
      stopMotion()
      motionQuery?.removeEventListener('change', onMotionPreferenceChange)
      resizeObserver?.disconnect()
      abort.abort()
      nodesLayer.replaceChildren()
      floatsLayer.replaceChildren()
      packetsLayer.replaceChildren()
      terminal.replaceChildren()
    }
  })
}
