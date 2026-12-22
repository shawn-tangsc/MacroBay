// @vitest-environment happy-dom
/**
 * 首页装饰任务包（2026-12-22 用户定）：即使当前没有真实交接流程，也要在在线席位之间周期性
 * 飞包（复用 `.mbh-packet`/`.mbh-dot` 视觉）；有真实工作记录标题时从记录的席位出发并带上同一
 * 标题，没有真实标题时不带标签；真实 flow 恢复后装饰包让位；减少动态档不飞。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mountHomeScene, type HomeSceneText } from './homeScene'
import {
  decorativeEdgeOf,
  decorativeSeatsOf,
  decorativeSourcesOf,
  pickDecorativeFlight,
  shouldRunDecorativeFlight,
  withoutDecorativeEdges,
  type HomeSceneSeat
} from './homeSceneFlows'
import type { SceneEdge } from './homeScenePaint'
import type { ResolvedHomeScreen } from './homeScreenText'

const TEXT: HomeSceneText = {
  status: { active: '进行中', busy: '忙碌', done: '完成', offline: '离线', idle: '待命' },
  terminal: { handoff: '交接', recv: '接收', sent: '发送', kept: '保留', channel: '频道' },
  now: () => '12:00'
}

const seat = (id: string, kind: HomeSceneSeat['kind'], status: HomeSceneSeat['status'], x = 0, y = 0): HomeSceneSeat =>
  ({ id, kind, status, x, y })

const SCREEN: ResolvedHomeScreen = {
  title: '生肖殿',
  terminalTitle: 'shell · demo',
  terminalIntro: [{ text: 'boot' }],
  duty: { actorId: 'lead', label: '值守', facts: ['今日 —'] },
  usage: { title: '用量', meta: '演示' },
  roles: [
    { id: 'lead', kind: 'lead', name: '甲', roleTitle: '调度', status: 'active', accent: '#3dfff0' },
    { id: 'beta', kind: 'member', name: '乙', roleTitle: '观察', status: 'done', accent: '#8b6bff' },
    { id: 'ext', kind: 'external', name: '丙', roleTitle: '外部', status: 'active', accent: '#ffd36b' },
    { id: 'sleep', kind: 'member', name: '丁', roleTitle: '离席', status: 'offline', accent: '#8899aa' }
  ],
  tasks: [],
  flows: []
}

const REAL_FLOW_SCREEN: ResolvedHomeScreen = {
  ...SCREEN,
  flows: [{ kind: 'dispatch', from: 'lead', to: 'beta', label: '派工', title: '派工' }]
}

const RECORD_TASK_SCREEN: ResolvedHomeScreen = {
  ...SCREEN,
  tasks: [{
    id: 'w:1', day: '2026-12-22', time: '10:00', actorName: '乙', actorId: 'beta',
    job: '查行情', badge: '完成', jobFromRecord: true
  }]
}

type Listener = (event: { matches: boolean }) => void

function stubMotionPreference(initialMatches: boolean): void {
  const listeners = new Set<Listener>()
  const query = {
    matches: initialMatches,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null as Listener | null,
    addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
    addListener: (listener: Listener) => listeners.add(listener),
    removeListener: (listener: Listener) => listeners.delete(listener),
    dispatchEvent: () => true
  }
  vi.stubGlobal('matchMedia', vi.fn(() => query))
}

const rectOf = (width: number, height: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect

type Host = Readonly<{
  root: HTMLElement
  stage: HTMLElement
  floats: HTMLElement
  packets: HTMLElement
  nodes: HTMLElement
  terminal: HTMLElement
}>

function createHost(): Host {
  const root = document.createElement('div')
  const stage = document.createElement('div')
  stage.className = 'mbh-stage'
  const canvas = document.createElement('canvas')
  const nodes = document.createElement('div')
  const floats = document.createElement('div')
  const packets = document.createElement('div')
  const terminal = document.createElement('div')
  stage.append(canvas, nodes, floats, packets)
  root.append(stage, terminal)
  document.body.append(root)
  return { root, stage, floats, packets, nodes, terminal }
}

function mount(host: Host, screen: ResolvedHomeScreen = SCREEN) {
  const canvas = host.stage.querySelector('canvas') as HTMLCanvasElement
  return mountHomeScene(
    { root: host.root, stage: host.stage, canvas, nodes: host.nodes, floats: host.floats, packets: host.packets, terminal: host.terminal },
    screen,
    TEXT
  )
}

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
}

type HotEdge = { x1: number; y1: number; cx: number; cy: number; x2: number; y2: number }

function installHotEdgeRecorder(): HotEdge[] {
  const hotEdges: HotEdge[] = []
  let current: Partial<HotEdge> = {}
  const gradient = { addColorStop: () => undefined }
  const context = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'moveTo') {
        return (x: number, y: number): void => { current = { ...current, x1: x, y1: y } }
      }
      if (prop === 'quadraticCurveTo') {
        return (cx: number, cy: number, x2: number, y2: number): void => {
          current = { ...current, cx, cy, x2, y2 }
        }
      }
      if (prop === 'setLineDash') {
        return (dash: readonly number[]): void => {
          if (dash[0] === 5 && dash[1] === 6) {
            hotEdges.push({
              x1: current.x1 ?? 0, y1: current.y1 ?? 0, cx: current.cx ?? 0,
              cy: current.cy ?? 0, x2: current.x2 ?? 0, y2: current.y2 ?? 0
            })
          }
        }
      }
      if (prop === 'createRadialGradient') return () => gradient
      return () => undefined
    },
    set() { return true }
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => context) as unknown as HTMLCanvasElement['getContext'])
  return hotEdges
}

let handles: Array<{ destroy: () => void }> = []

beforeEach(() => {
  handles = []
  vi.stubGlobal('ResizeObserver', undefined)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mbh-stage') ? rectOf(1024, 768) : rectOf(0, 0)
  })
})

afterEach(() => {
  for (const handle of handles.splice(0)) handle.destroy()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('装饰任务包的纯判据', () => {
  it('在线席位只取 member / lead / external 且非 offline', () => {
    expect(decorativeSeatsOf([
      { role: { id: 'a', kind: 'lead', status: 'active' }, x: 1, y: 2 },
      { role: { id: 'b', kind: 'member', status: 'idle' }, x: 3, y: 4 },
      { role: { id: 'c', kind: 'external', status: 'done' }, x: 5, y: 6 },
      { role: { id: 'd', kind: 'member', status: 'offline' }, x: 7, y: 8 }
    ]).map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
  })

  it('没有真实流程、在线席位 ≥2 且非减少动态才运行装饰包', () => {
    const seats = [seat('a', 'lead', 'active', 10, 10), seat('b', 'member', 'done', 100, 40)]
    expect(shouldRunDecorativeFlight({ flows: [], seats, reducedMotion: false })).toBe(true)
    expect(shouldRunDecorativeFlight({ flows: [{}], seats, reducedMotion: false })).toBe(false)
    expect(shouldRunDecorativeFlight({ flows: [], seats, reducedMotion: true })).toBe(false)
    expect(shouldRunDecorativeFlight({ flows: [], seats: seats.slice(0, 1), reducedMotion: false })).toBe(false)
  })

  it('选对是两个不同席位，曲线有横向弯曲且同序列可复现', () => {
    const seats = [seat('a', 'lead', 'active', 0, 0), seat('b', 'member', 'done', 200, 0), seat('c', 'member', 'idle', 100, 120)]
    const sequence = (): (() => number) => {
      const values = [0.1, 0.1, 0.25, 0.9, 0.5]
      let index = 0
      return () => values[index++] ?? 0.5
    }
    const first = pickDecorativeFlight(seats, sequence())
    const second = pickDecorativeFlight(seats, sequence())
    expect(first).toEqual(second)
    expect(first).not.toBeNull()
    expect(first!.from.id).not.toBe(first!.to.id)
    const mid = { x: (first!.from.x + first!.to.x) / 2, y: (first!.from.y + first!.to.y) / 2 }
    expect(first!.control.x === mid.x && first!.control.y === mid.y).toBe(false)
    expect(first!.duration).toBeGreaterThanOrEqual(1300)
    expect(first!.duration).toBeLessThanOrEqual(1800)
    expect(pickDecorativeFlight(seats.slice(0, 1), sequence())).toBeNull()
  })

  it('装饰边与真实 hot/temp 边同形，但带 decor 标记，清理时只删装饰边', () => {
    const seats = [seat('a', 'lead', 'active', 0, 0), seat('b', 'member', 'done', 200, 0)]
    const flight = pickDecorativeFlight(seats, () => 0.1)!
    const edge = decorativeEdgeOf(flight)
    expect(edge).toMatchObject({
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
      type: 'mesh',
      color: '#3dfff0',
      control: flight.control
    })
    expect(decorativeEdgeOf({ ...flight, to: { ...flight.to, kind: 'external' } }).type).toBe('spine')

    const realTempEdge: SceneEdge = {
      x1: 1, y1: 1, x2: 2, y2: 2, hot: true, soft: true, temp: true, type: 'mesh', color: '#3dfff0'
    }
    expect(withoutDecorativeEdges([edge, realTempEdge])).toEqual([realTempEdge])
  })

  it('装饰来源只取真实工作记录标题：跳过状态词兜底、空标题和无执行者', () => {
    const tasks = [
      { id: 'w:1', day: '', time: '', actorName: '乙', actorId: 'beta', job: '查行情', badge: '完成', jobFromRecord: true as const },
      { id: 'w:2', day: '', time: '', actorName: '乙', actorId: 'beta', job: '失败', badge: '失败' },
      { id: 'w:3', day: '', time: '', actorName: '乙', actorId: 'beta', job: '  ', badge: '完成', jobFromRecord: true as const },
      { id: 'w:4', day: '', time: '', actorName: '乙', job: '没有执行者', badge: '完成', jobFromRecord: true as const }
    ]
    expect(decorativeSourcesOf(tasks)).toEqual([{ actorId: 'beta', label: '查行情' }])
  })

  it('有真实标题时从该记录席位出发、标签是同一标题；席位离线或无来源时退化无标签', () => {
    const seats = [
      seat('lead', 'lead', 'active', 0, 0),
      seat('beta', 'member', 'done', 200, 0),
      seat('ext', 'external', 'active', 100, 120)
    ]
    const flight = pickDecorativeFlight(seats, () => 0.1, [{ actorId: 'beta', label: '查行情' }])!
    expect(flight.from.id).toBe('beta')
    expect(flight.to.id).not.toBe('beta')
    expect(flight.label).toBe('查行情')

    // 记录的席位不在线 → 不使用它的标题，退回无标签普通选对。
    const offline = pickDecorativeFlight(seats.slice(0, 2), () => 0.1, [{ actorId: 'ext', label: '查行情' }])!
    expect(offline.label).toBeUndefined()
    expect([offline.from.id, offline.to.id].sort()).toEqual(['beta', 'lead'])
  })
})

describe('首页挂载：装饰包与真实流程', () => {
  it('flows=[] 且在线节点 ≥2 → 生成无标签装饰包并周期性循环', async () => {
    stubMotionPreference(false)
    let now = 0
    const frames: FrameRequestCallback[] = []
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void) => {
      handler()
      return 0
    }) as unknown as typeof setTimeout)

    const host = createHost()
    handles.push(mount(host))
    expect(rafSpy).toHaveBeenCalled()

    const firstPacket = host.packets.querySelector<HTMLElement>('.mbh-packet[data-decor="true"]')
    expect(firstPacket).not.toBeNull()
    expect(firstPacket!.querySelector('.mbh-dot')).not.toBeNull()
    expect(firstPacket!.querySelector('.mbh-lbl')).toBeNull()
    expect(firstPacket!.textContent).toBe('')

    // 推完这一飞并跨过间隔：循环必须生成下一只装饰包（旧包已移除）。
    now += 5000
    for (const callback of frames.splice(0)) callback(now)
    await flushMicrotasks()
    const secondPacket = host.packets.querySelector<HTMLElement>('.mbh-packet[data-decor="true"]')
    expect(secondPacket).not.toBeNull()
    expect(secondPacket).not.toBe(firstPacket)
  })

  it('装饰路径不改节点 status 与状态词', async () => {
    stubMotionPreference(false)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    const host = createHost()
    handles.push(mount(host))
    const statuses = [...host.nodes.querySelectorAll<HTMLElement>('.mbh-node')].map((node) => node.dataset.status)
    const tags = [...host.nodes.querySelectorAll<HTMLElement>('.mbh-node .mbh-tag')].map((tag) => tag.textContent)
    expect(statuses).toEqual(['active', 'done', 'active', 'offline'])
    expect(tags).toEqual(['进行中', '完成', '进行中', '离线'])

    await flushMicrotasks()
    expect([...host.nodes.querySelectorAll<HTMLElement>('.mbh-node')].map((node) => node.dataset.status)).toEqual(statuses)
    expect([...host.nodes.querySelectorAll<HTMLElement>('.mbh-node .mbh-tag')].map((tag) => tag.textContent)).toEqual(tags)
  })

  it('有真实 flows 时走真实流程（带标签包），装饰包让位', async () => {
    stubMotionPreference(false)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    const host = createHost()
    handles.push(mount(host, REAL_FLOW_SCREEN))

    expect(host.packets.querySelectorAll('.mbh-packet[data-decor="true"]')).toHaveLength(0)
    const realPacket = host.packets.querySelector<HTMLElement>('.mbh-packet:not([data-decor])')
    expect(realPacket).not.toBeNull()
    expect(realPacket!.querySelector<HTMLElement>('.mbh-lbl')?.textContent).toBe('派工')
    expect(host.nodes.querySelector<HTMLElement>('.mbh-node[data-slot="1"]')?.dataset.status).toBe('busy')
  })

  it('真实 flow 到达时清掉在飞的装饰包，装饰让位', async () => {
    stubMotionPreference(false)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    const host = createHost()
    const scene = mount(host)
    handles.push(scene)
    expect(host.packets.querySelectorAll('.mbh-packet[data-decor="true"]')).toHaveLength(1)

    scene.update(REAL_FLOW_SCREEN)
    await flushMicrotasks()
    expect(host.packets.querySelectorAll('.mbh-packet[data-decor="true"]')).toHaveLength(0)
    expect(host.packets.querySelector<HTMLElement>('.mbh-packet .mbh-lbl')?.textContent).toBe('派工')
  })

  it('reducedMotion 档不产生装饰包', () => {
    stubMotionPreference(true)
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame')
    const host = createHost()
    handles.push(mount(host))
    expect(host.packets.querySelectorAll('.mbh-packet')).toHaveLength(0)
    expect(rafSpy).not.toHaveBeenCalled()
  })

  it('有真实工作记录标题时装饰包带上同一标题、来自记录席位，且不改节点状态', async () => {
    stubMotionPreference(false)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    const host = createHost()
    handles.push(mount(host, RECORD_TASK_SCREEN))
    const packet = host.packets.querySelector<HTMLElement>('.mbh-packet[data-decor="true"]')
    expect(packet).not.toBeNull()
    const label = packet!.querySelector<HTMLElement>('.mbh-lbl')
    expect(label?.textContent).toBe('查行情')
    expect(packet!.title).toBe('查行情')
    expect(packet!.querySelectorAll('.mbh-lbl')).toHaveLength(1)
    expect([...host.nodes.querySelectorAll<HTMLElement>('.mbh-node')].map((node) => node.dataset.status))
      .toEqual(['active', 'done', 'active', 'offline'])
    await flushMicrotasks()
  })

  it('没有真实工作记录标题时不显示空框/占位字（状态词兜底不上标签）', () => {
    stubMotionPreference(false)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
    const host = createHost()
    handles.push(mount(host, {
      ...SCREEN,
      tasks: [{ id: 'w:2', day: '2026-12-22', time: '10:00', actorName: '乙', actorId: 'beta', job: '失败', badge: '失败' }]
    }))
    const packet = host.packets.querySelector<HTMLElement>('.mbh-packet[data-decor="true"]')
    expect(packet).not.toBeNull()
    expect(packet!.querySelector('.mbh-lbl')).toBeNull()
    expect(packet!.textContent).toBe('')
    expect(packet!.getAttribute('title')).toBeNull()
  })

  it('装饰飞行期间有临时 hot 边（控制点与包同一条曲线），结束后移除', async () => {
    stubMotionPreference(false)
    let now = 0
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    // 只记录 sleep，不立刻推进下一轮，方便观察飞行结束后的边。
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((() => 1) as unknown as typeof setTimeout)

    const hotEdges = installHotEdgeRecorder()

    const host = createHost()
    handles.push(mount(host))
    // 跑一帧 tick：此时装饰包在飞，画布应画出一条 hot 虚线。
    for (const callback of frames.splice(0)) callback(now)
    await flushMicrotasks()
    expect(hotEdges.length).toBeGreaterThan(0)

    // 推完这一飞：包与边都收掉；下一轮还在 sleep，再画一帧时没有 hot 边。
    now += 5000
    for (const callback of frames.splice(0)) callback(now)
    await flushMicrotasks()
    expect(host.packets.querySelectorAll('.mbh-packet[data-decor="true"]')).toHaveLength(0)
    hotEdges.length = 0
    now += 16
    for (const callback of frames.splice(0)) callback(now)
    await flushMicrotasks()
    expect(hotEdges).toHaveLength(0)
  })

  it('飞行中图因上下线变化重建时，在飞的装饰虚线被带进新图', async () => {
    stubMotionPreference(false)
    let now = 0
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((() => 1) as unknown as typeof setTimeout)
    const hotEdges = installHotEdgeRecorder()
    const host = createHost()
    const scene = mount(host)
    handles.push(scene)
    for (const callback of frames.splice(0)) callback(now)
    await flushMicrotasks()
    expect(hotEdges.length).toBeGreaterThan(0)

    // 离线席位转在线 → 图签名变化、graph 被重建；在飞的装饰边应被带进新图。
    hotEdges.length = 0
    scene.update({
      ...SCREEN,
      roles: SCREEN.roles.map((role) => role.id === 'sleep' ? { ...role, status: 'active' } : role)
    })
    now += 16
    for (const callback of frames.splice(0)) callback(now)
    await flushMicrotasks()
    expect(hotEdges.length).toBeGreaterThan(0)
  })
})
