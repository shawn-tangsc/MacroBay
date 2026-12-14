// @vitest-environment happy-dom
import { act, createElement } from 'react'
import type React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'
import { BypassEmbedSurface } from './BypassEmbedSurface'
import { claimBypassEmbedHost, resetBypassEmbedHostOwner } from './bypassEmbedOwnership'

/**
 * **页签被隐藏时，宿主不做看不见的活**（2026-12-13，主窗渲染进程烧 CPU 那轮的口径）。
 *
 * 判据不是「少调几次」，而是**零调用**：工作区的非活动页签只是 hidden、仍然挂载，
 * 里面的宿主若照旧每 2 秒问一次 `bypassEmbed.status()`，读者在别的页上，这条 IPC 一秒不到就要跑一次，
 * 视图此刻还是 0×0 —— 问出来的结论没有任何人看得见。
 *
 * 切回可见必须**立刻补问一次**：隐藏期间视图可能已经失败，回来第一时间要能把失败态画出来，
 * 而不是等下一个 2 秒。
 */

let root: Root | undefined

type Rect = { x: number; y: number; width: number; height: number }

const bridge = {
  attach: vi.fn(async (_rect: Rect) => ({ status: 'starting' as const })),
  setBounds: vi.fn(async (_rect: Rect) => undefined),
  detach: vi.fn(async () => undefined),
  retry: vi.fn(async () => ({ status: 'starting' as const })),
  status: vi.fn(async () => ({ status: 'ready' as const })),
  focus: vi.fn(async () => ({ status: 'ok' }))
}

beforeEach(() => {
  resetBypassEmbedHostOwner()
  claimBypassEmbedHost('tab')
  for (const fn of Object.values(bridge)) fn.mockClear()
  Object.assign(window, { platform: { bypassEmbed: bridge } })
  // happy-dom 没有 ResizeObserver：这一层不关心矩形，观察器用空壳顶掉。
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  vi.useFakeTimers()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/**
 * `children` 放在 props 里而不是 `createElement` 的第三参：`PageActivationProvider` 的 `children`
 * 是必填 prop，用三参形式 TS 会报 TS2769（用例照跑，只有预检的提交树 tsc 会红）。
 */
function renderSurface(active: boolean): React.ReactElement {
  return createElement(PageActivationProvider, {
    active,
        children: createElement(BypassEmbedSurface, { language: 'zh-CN', owner: 'tab', hosting: true })
  })
}

async function mount(active: boolean): Promise<void> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(renderSurface(active))
  })
}

async function swap(active: boolean): Promise<void> {
  await act(async () => {
    root?.render(renderSurface(active))
  })
}

describe('隐藏页签：不轮询视图状态', () => {
  it('隐藏期间三个周期内一次 status 都不发', async () => {
    await mount(false)
    await act(async () => { vi.advanceTimersByTime(6_000) })
    expect(bridge.status).not.toHaveBeenCalled()
  })

  it('切回可见：先 attach 再报 bounds（顺序反了就会把 0×0 报上去）', async () => {
    await mount(false)
    await act(async () => { vi.advanceTimersByTime(4_000) })
    // 挂载那一次（含 400/900ms 的补测）先清掉：这里只看「切回可见」这一次翻转做了什么。
    bridge.attach.mockClear()
    bridge.setBounds.mockClear()

    await swap(true)
    expect(bridge.attach).toHaveBeenCalledTimes(1)
    expect(bridge.setBounds).toHaveBeenCalledTimes(1)
    // 判据是**调用顺序**：attach 的调用序号必须早于 setBounds。
    const attachOrder = bridge.attach.mock.invocationCallOrder[0]
    const boundsOrder = bridge.setBounds.mock.invocationCallOrder[0]
    expect(attachOrder).toBeLessThan(boundsOrder)
    // 报的就是**这次挂上去的那块矩形**（同一个测量来源），不是隐藏期间留下的旧值。
    // happy-dom 没有布局，宽高都是 0；这条断言比的是「同一份矩形」，不是像素。
    expect(bridge.setBounds.mock.calls[0][0]).toEqual(bridge.attach.mock.calls[0][0])
  })

  it('切回可见后，状态轮询按 2 秒节奏恢复', async () => {
    await mount(false)
    await swap(true)
    bridge.status.mockClear()
    expect(bridge.status).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(2_000) })
    expect(bridge.status).toHaveBeenCalledTimes(1)
  })
})
