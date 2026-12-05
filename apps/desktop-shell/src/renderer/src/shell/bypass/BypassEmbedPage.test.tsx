// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { platformText } from '../../i18n/platformText'
import { BypassEmbedPage } from './BypassEmbedPage'
import { BYPASS_DRAWER_EVENT } from './bypassEmbedEvents'
import {
  claimBypassEmbedHost, releaseBypassEmbedHost, requestBypassEmbedDrawer, resetBypassEmbedHostOwner
} from './bypassEmbedOwnership'

/**
 * 「页签与抽屉同一时刻只有一处显示」（2026-12-05）。
 *
 * 判据不是「调用过 attach」，而是：抽屉拿着时这一页**不碰视图**、并且给出取回出口；
 * 没人拿着时它接回来。视图只有一个，谁碰它谁负责——两边都碰就是互相挤走。
 */

let root: Root | undefined

const bridge = {
  attach: vi.fn(async () => ({ status: 'starting' as const })),
  setBounds: vi.fn(async () => undefined),
  detach: vi.fn(async () => undefined),
  retry: vi.fn(async () => ({ status: 'starting' as const })),
  status: vi.fn(async () => ({ status: 'ready' as const })),
  focus: vi.fn(async () => ({ status: 'ok' }))
}

beforeEach(() => {
  resetBypassEmbedHostOwner()
  bridge.attach.mockClear()
  bridge.setBounds.mockClear()
  bridge.detach.mockClear()
  bridge.focus.mockClear()
  Object.assign(window, { platform: { bypassEmbed: bridge } })
  // happy-dom 没有 ResizeObserver：这一层只关心「有没有碰视图」，观察器本身用空壳顶掉。
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function mount(): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(createElement(BypassEmbedPage, { language: 'zh-CN' })))
  return container
}

describe('页签：没人拿着时接回来', () => {
  it('挂上就认领并 attach 这块矩形；**不碰聚焦开关**（页签要完整界面）', async () => {
    await mount()
    expect(bridge.attach).toHaveBeenCalledTimes(1)
    expect(bridge.focus).not.toHaveBeenCalled()
    const rect = (bridge.attach.mock.calls[0] as unknown as [{ width: number; height: number }])[0]
    expect(rect).toHaveProperty('width')
    expect(rect).toHaveProperty('height')
  })
})

describe('页签：抽屉拿着时让位', () => {
  it('显示占位、绝不 attach，也给一个取回出口', async () => {
    claimBypassEmbedHost('drawer', { preempt: true })
    const container = await mount()
    const elsewhere = container.querySelector('[data-bypass-embed="elsewhere"]')
    expect(elsewhere).not.toBeNull()
    expect(container.textContent).toContain(platformText['zh-CN'].bypass.inDrawer)
    expect(bridge.attach).not.toHaveBeenCalled()
    expect(bridge.setBounds).not.toHaveBeenCalled()
  })

  it('点「取回到这里」发关闭事件（不自己去抢视图）', async () => {
    claimBypassEmbedHost('drawer', { preempt: true })
    const container = await mount()
    const dispatched: Array<{ open?: boolean }> = []
    const listener = (event: Event): void => {
      dispatched.push((event as CustomEvent<{ open?: boolean }>).detail)
    }
    window.addEventListener(BYPASS_DRAWER_EVENT, listener)
    const button = container.querySelector('button')
    expect(button).not.toBeNull()
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    window.removeEventListener(BYPASS_DRAWER_EVENT, listener)
    expect(dispatched).toEqual([{ open: false }])
    expect(bridge.attach).not.toHaveBeenCalled()
  })
})

/**
 * 「先持有、再被抢」这条路径（2026-12-05 抽屉一直转圈的真机根因）。
 *
 * 页签先持有并报过真实矩形；抽屉抢占后，页签的 effect 会因为 hosting 变 false 重跑——
 * 如果那里顺手报一次 0×0，主进程就会 setVisible(false)，**把抽屉刚挂上的视图藏掉**，
 * 用户看到的是永远转圈。所以被抢占的一方**一次都不能发**（含 0×0）。
 *
 * 注意：旧用例只覆盖了「页签从未持有」的情况，所以它当时是绿的——这条补的是那条缺的路径。
 */
describe('页签被抽屉抢占：不许再发矩形', () => {
  it('抢占之后页签一次 setBounds 都不发（含 0×0）', async () => {
    await mount()
    expect(bridge.attach).toHaveBeenCalledTimes(1)
    // 抢占前它一直在报（ResizeObserver/scroll 那些），这里只关心抢占之后。
    bridge.setBounds.mockClear()
    await act(async () => {
      claimBypassEmbedHost('drawer', { preempt: true })
    })
    expect(bridge.setBounds).not.toHaveBeenCalled()
  })

  it('抽屉交还之后页签重新接回来并重新报矩形', async () => {
    await mount()
    claimBypassEmbedHost('drawer', { preempt: true })
    await act(async () => {})
    bridge.setBounds.mockClear()
    await act(async () => {
      releaseBypassEmbedHost('drawer')
    })
    // 认领 → 重渲染 → effect 重新 attach 是两跳，等它落定。
    await act(async () => {})
    // 接回来必须**重新 attach**：被抢占时视图可能已被 setVisible(false)，只报 bounds 接不回来。
    // （矩形是多少这里断不了——happy-dom 没有布局；真数字由 scripts/check-bypass-layout.mjs 量。）
    expect(bridge.attach.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

/**
 * 真机 ping-pong（2026-12-05，每 4 秒一轮）：抽屉持有期间页签仍在报 0×0，把视图反复藏掉。
 *
 * 上一版的判据只看「这一刻谁持有」，漏了**抽屉还没抢到持有权的那几帧**：页签看到 owner 是 null
 * 就认领并挂 Surface，于是又发矩形。这次补的是更早的信号：抽屉一开就登记 `requestDrawer(true)`，
 * 这期间页签**连认领都不许**，Surface 也不挂。
 */
describe('抽屉开着期间：页签一次 setBounds 都不发', () => {
  it('抽屉一开，页签立刻让位（占位），不再挂 Surface', async () => {
    await mount()
    expect(bridge.attach).toHaveBeenCalledTimes(1)
    await act(async () => {
      requestBypassEmbedDrawer(true)
    })
    expect(document.querySelector('[data-bypass-embed="elsewhere"]')).not.toBeNull()
    expect(document.querySelector('[data-bypass-embed="host"]')).toBeNull()
  })

  it('抽屉持有期间，页签重渲染也不发 attach/setBounds（含 0×0）', async () => {
    await mount()
    await act(async () => {
      requestBypassEmbedDrawer(true)
    })
    await act(async () => {
      claimBypassEmbedHost('drawer', { preempt: true })
    })
    await act(async () => {})
    // 从这里开始是「抽屉持有期间」：清掉计时，再触发一次页签重渲染（claim 会通知订阅者）。
    bridge.attach.mockClear()
    bridge.setBounds.mockClear()
    await act(async () => {
      claimBypassEmbedHost('drawer', { preempt: true })
    })
    await act(async () => {})
    expect(bridge.attach).not.toHaveBeenCalled()
    expect(bridge.setBounds).not.toHaveBeenCalled()
  })

  it('抽屉关掉之后页签接回来（重新 attach）', async () => {
    await mount()
    await act(async () => { requestBypassEmbedDrawer(true) })
    await act(async () => { claimBypassEmbedHost('drawer', { preempt: true }) })
    bridge.attach.mockClear()
    await act(async () => { releaseBypassEmbedHost('drawer') })
    await act(async () => { requestBypassEmbedDrawer(false) })
    await act(async () => {})
    expect(bridge.attach.mock.calls.length).toBeGreaterThan(0)
  })
})
