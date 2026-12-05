// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { platformText } from '../../i18n/platformText'
import { BypassEmbedPage } from './BypassEmbedPage'
import { BYPASS_DRAWER_EVENT } from './bypassEmbedEvents'
import { claimBypassEmbedHost, resetBypassEmbedHostOwner } from './bypassEmbedOwnership'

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
