// @vitest-environment happy-dom
/**
 * 减少动态（`prefers-reduced-motion: reduce`）判据：页面不再自旋、不飘粒子、不发任务包。
 *
 * 这一页是全页持续动效（96s 自旋 + 脉冲 + 粒子 + 任务包），系统设成「减少动态」时必须停下来 ——
 * 判据看两件可判定的行为：**不再申请动画帧**，以及**节点坐标不再随帧变化**；normal 档必须照旧在动，
 * 否则这条用例反过来证明不了「reduce 才停」。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HomePage } from './HomePage'
import type { ResolvedHomeScreen } from './homeScreenText'

const SNAPSHOT: ResolvedHomeScreen = {
  title: '生肖殿',
  terminalTitle: 'shell · demo',
  terminalIntro: [{ text: 'boot' }],
  duty: { actorId: 'lead', label: '值守', facts: ['今日 —'] },
  usage: { title: '用量', meta: '演示' },
  roles: [
    { id: 'lead', kind: 'lead', name: '甲', roleTitle: '调度', status: 'active', accent: '#3dfff0' },
    { id: 'beta', kind: 'member', name: '乙', roleTitle: '观察', status: 'done', accent: '#8b6bff' }
  ],
  tasks: [],
  flows: [{ kind: 'dispatch', from: 'lead', to: 'beta', label: '派工', title: '派工' }]
}

type Listener = (event: { matches: boolean }) => void

function stubMotionPreference(initialMatches: boolean) {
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
  return {
    setMatches(next: boolean) {
      query.matches = next
      for (const listener of [...listeners]) listener({ matches: next })
    }
  }
}

let container: HTMLDivElement | undefined
let root: Root | undefined

const rectOf = (width: number, height: number): DOMRect =>
  ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height, toJSON: () => ({}) }) as DOMRect

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  // happy-dom 没有布局引擎；首页按真实可见舞台尺寸（非 0）挂载。
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mbh-stage') ? rectOf(1024, 768) : rectOf(0, 0)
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

async function renderPage(): Promise<void> {
  await act(async () => {
    root?.render(createElement(HomePage, { language: 'zh-CN', screen: SNAPSHOT }))
  })
}

function nodePositions(): string[] {
  return [...(container?.querySelectorAll<HTMLElement>('.mbh-node') ?? [])].map((node) => `${node.style.left}/${node.style.top}`)
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('prefers-reduced-motion', () => {
  it('reduce 档：不申请动画帧，节点坐标不再随帧变化，也不发任务包', async () => {
    stubMotionPreference(true)
    const frameSpy = vi.spyOn(window, 'requestAnimationFrame')
    await renderPage()

    const first = nodePositions()
    expect(first.length).toBe(2)
    await act(async () => {
      await wait(60)
    })
    expect(nodePositions()).toEqual(first)
    expect(container?.querySelectorAll('.mbh-packet')).toHaveLength(0)
    expect(frameSpy).not.toHaveBeenCalled()
  })

  it('normal 档：照旧申请动画帧（这条防止把「停止」实现成「永远不动」）', async () => {
    stubMotionPreference(false)
    const frameSpy = vi.spyOn(window, 'requestAnimationFrame')
    await renderPage()
    await act(async () => {
      await wait(30)
    })
    expect(frameSpy).toHaveBeenCalled()
  })

  it('系统设置中途变化要能切换：reduce → normal 开始动，normal → reduce 停下来', async () => {
    const preference = stubMotionPreference(true)
    await renderPage()
    const still = nodePositions()

    await act(async () => {
      preference.setMatches(false)
      await wait(60)
    })
    expect(nodePositions()).not.toEqual(still)

    // 切回 reduce：位置会回到「0 秒」的静态帧（不是停在刚才那一帧），之后不再变。
    await act(async () => {
      preference.setMatches(true)
    })
    const settled = nodePositions()
    await act(async () => {
      await wait(60)
    })
    expect(nodePositions()).toEqual(settled)
  })
})
