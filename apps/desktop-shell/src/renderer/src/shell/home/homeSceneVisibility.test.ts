// @vitest-environment happy-dom
/**
 * 首页舞台在隐藏页签（尺寸 0）里挂载后的可见性行为：
 *  - 隐藏时不按 0×0 定局；变可见/切回页签后重新量尺寸、重排节点；
 *  - 隐藏期间收到的 screen.update 不丢，恢复可见后新流水与节点状态都在。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HomePage } from './HomePage'
import type { ResolvedHomeScreen } from './homeScreenText'

const SNAPSHOT: ResolvedHomeScreen = {
  title: '生肖殿',
  terminalTitle: 'zsh',
  terminalIntro: [{ text: 'boot line' }],
  duty: { actorId: 'alpha', label: '值守', facts: ['今日 —'] },
  usage: { title: '用量', meta: '演示' },
  roles: [
    { id: 'alpha', kind: 'lead', name: '甲', roleTitle: '调度', status: 'active', accent: '#3dfff0' },
    { id: 'beta', kind: 'member', name: '乙', roleTitle: '观察', status: 'active', accent: '#8b6bff' },
    { id: 'gamma', kind: 'member', name: '丙', roleTitle: '值守', status: 'done', accent: '#ffd36b' }
  ],
  tasks: [],
  flows: [{ kind: 'dispatch', from: 'alpha', to: 'beta', label: '派工', title: '派工' }]
}

type ObserverEntry = { target: Element; callback: () => void }
let observers: ObserverEntry[] = []
let stageSize = { width: 0, height: 0 }

class FakeResizeObserver {
  private readonly entries: ObserverEntry[] = []
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element): void {
    const entry: ObserverEntry = {
      target,
      callback: () => this.callback([], this as unknown as ResizeObserver)
    }
    this.entries.push(entry)
    observers.push(entry)
  }
  unobserve(target: Element): void {
    for (const entry of this.entries.filter((candidate) => candidate.target === target)) {
      observers = observers.filter((candidate) => candidate !== entry)
    }
    this.entries.splice(0, this.entries.length, ...this.entries.filter((entry) => entry.target !== target))
  }
  disconnect(): void {
    for (const entry of this.entries) observers = observers.filter((candidate) => candidate !== entry)
    this.entries.length = 0
  }
}

const rectOf = (width: number, height: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect

let container: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  observers = []
  stageSize = { width: 0, height: 0 }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true
  })))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mbh-stage') ? rectOf(stageSize.width, stageSize.height) : rectOf(0, 0)
  })
})

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => {
      current.unmount()
    })
  }
  container = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function render(screen: ResolvedHomeScreen = SNAPSHOT, active = true): Promise<void> {
  await act(async () => {
    root?.render(createElement(
      PageActivationProvider,
      { active, children: createElement(HomePage, { language: 'zh-CN', screen }) }
    ))
  })
}

async function notifyStageResize(): Promise<void> {
  await act(async () => {
    for (const observer of [...observers]) observer.callback()
  })
}

describe('首页舞台：隐藏挂载不按 0×0 定局', () => {
  it('隐藏（rect 0）挂载后，可见时按舞台尺寸重排画布与节点', async () => {
    await render()
    const stage = container!.querySelector<HTMLElement>('.mbh-stage')!
    const canvas = container!.querySelector<HTMLCanvasElement>('.mbh-canvas')!
    expect(observers.some((observer) => observer.target === stage)).toBe(true)
    // 隐藏挂载不写 0×0 画布。
    expect(canvas.style.width).toBe('')
    expect(canvas.style.height).toBe('')

    stageSize = { width: 800, height: 600 }
    await notifyStageResize()

    expect(canvas.style.width).toBe('800px')
    expect(canvas.style.height).toBe('600px')
    expect(canvas.width).toBeGreaterThan(0)
    expect(canvas.height).toBeGreaterThan(0)
    const positions = [...container!.querySelectorAll<HTMLElement>('.mbh-node')]
      .map((node) => `${node.style.left}/${node.style.top}`)
    expect(positions).toHaveLength(3)
    expect(new Set(positions).size).toBeGreaterThan(1)
  })

  it('隐藏期间的 screen.update 不丢：恢复可见后新流水与节点状态都生效', async () => {
    await render()
    const next: ResolvedHomeScreen = {
      ...SNAPSHOT,
      terminalIntro: [...SNAPSHOT.terminalIntro, { text: 'hidden-appended' }],
      roles: SNAPSHOT.roles.map((role) => (role.id === 'beta' ? { ...role, status: 'done' } : role))
    }
    await render(next)
    const canvas = container!.querySelector<HTMLCanvasElement>('.mbh-canvas')!
    expect(container!.querySelector('.mbh-term')?.textContent).toContain('hidden-appended')
    expect(container!.querySelector<HTMLElement>('.mbh-node[data-slot="1"]')?.dataset.status).toBe('done')
    expect(canvas.style.width).toBe('')

    stageSize = { width: 900, height: 500 }
    await notifyStageResize()

    expect(canvas.style.width).toBe('900px')
    expect(canvas.style.height).toBe('500px')
    expect(container!.querySelector('.mbh-term')?.textContent).toContain('hidden-appended')
    expect(container!.querySelector<HTMLElement>('.mbh-node[data-slot="1"]')?.dataset.status).toBe('done')
  })

  it('页签 active 变 true 时触发重排（不依赖 ResizeObserver 回调）', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    await render(SNAPSHOT, false)
    const canvas = container!.querySelector<HTMLCanvasElement>('.mbh-canvas')!
    expect(canvas.style.width).toBe('')

    stageSize = { width: 640, height: 480 }
    await render(SNAPSHOT, true)
    await act(async () => {
      await Promise.resolve()
    })
    expect(canvas.style.width).toBe('640px')
    expect(canvas.style.height).toBe('480px')
  })
})
