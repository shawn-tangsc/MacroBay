// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellAgentDock } from './agentDock'
import { BYPASS_DRAWER_EVENT } from './bypass/bypassEmbedEvents'
import { requestBypassEmbedDrawer, resetBypassEmbedHostOwner } from './bypass/bypassEmbedOwnership'

/**
 * 壳层这一半的判据：那颗全局浮钮在不在、点下去是不是发那条「开 DSH 抽屉」的事件、
 * 两档尺寸对不对、锚点属性在不在。
 *
 * 「每一页都在」由结构保证：它挂在 `.page-body` 里、**没有任何页面 kind 条件**——
 * 所以这里同时把 `AppShellView` 的挂载点钉住（删掉那行、或给它包一层条件，都会红）。
 */

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

beforeEach(() => {
  document.body.replaceChildren()
  resetBypassEmbedHostOwner()
})

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(<ShellAgentDock label="AI（直连）" labelKey="nav.bypass" />)
  })
  await act(async () => {
    await Promise.resolve()
  })
  return host
}

function dockButton(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>('[data-agent-floating-button]')
}

describe('ShellAgentDock：全局浮钮', () => {
  it('renders the floating control with the anchor the embed drawer focuses on close', async () => {
    await mount()

    const button = dockButton()
    expect(button).not.toBeNull()
    // `BypassEmbedDrawer` 关闭时按这个属性回焦，缺了就是静默把焦点丢回 body。
    expect(button?.getAttribute('aria-label')).toBe('AI（直连）')
  })

  it('opens the existing DSH drawer when clicked: one app-shell event, open: true', async () => {
    const received: unknown[] = []
    const listener = (event: Event): void => {
      received.push((event as CustomEvent).detail)
    }
    window.addEventListener(BYPASS_DRAWER_EVENT, listener)
    await mount()

    await act(async () => dockButton()?.click())

    expect(received).toEqual([{ open: true }])
    // 宿主自己不开任何面板：点完屏上仍然只有那颗钮。
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    window.removeEventListener(BYPASS_DRAWER_EVENT, listener)
  })

  /**
   * 「抽屉开着」这件事读的是**共享的权威状态**（`bypassEmbedOwnership`），不是这里自己数事件。
   *
   * 2026-12-06 真机（窄窗口）钮不见了：自己监听事件时，一条不带 detail 的偶发事件会被当成
   * 「还开着」，钮就永久藏住。所以三条判据：共享状态开→藏、关→回、偶发事件不许藏。
   */
  it('hides while the drawer is really open and comes back however it closed', async () => {
    await mount()
    expect(dockButton()).not.toBeNull()

    await act(async () => {
      requestBypassEmbedDrawer(true)
    })
    // 抽屉整屏占着，再露一颗入口就是第二层。
    expect(dockButton()).toBeNull()

    // 关闭键 / 遮罩 / Esc / 组件卸载，最后都落到这一处撤销。
    await act(async () => {
      requestBypassEmbedDrawer(false)
    })
    expect(dockButton()).not.toBeNull()
  })

  it('an incidental event without detail must not hide the button for good', async () => {
    await mount()
    expect(dockButton()).not.toBeNull()

    await act(async () => {
      window.dispatchEvent(new CustomEvent(BYPASS_DRAWER_EVENT))
      await Promise.resolve()
    })

    expect(dockButton()).not.toBeNull()
  })

  it('is the same control at both tiers: 56 wide, 44 narrow, both draggable and non-scrolling', async () => {
    await mount()
    expect(dockButton()?.style.width).toBe('56px')
    expect(dockButton()?.style.left).toBe(`${window.innerWidth - 56 - 16}px`)
    expect(dockButton()?.style.touchAction).toBe('none')

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    // 窄档判定走媒体查询：把视口说成 960 以下，组件自己会切到 44。
    const narrowQuery = (query: string) => ({
      matches: query === '(max-width: 960px)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    }) as unknown as MediaQueryList
    const original = window.matchMedia
    window.matchMedia = narrowQuery
    await mount()

    expect(dockButton()?.style.width).toBe('44px')
    expect(dockButton()?.style.left).toBe(`${window.innerWidth - 44 - 12}px`)
    expect(dockButton()?.style.touchAction).toBe('none')
    window.matchMedia = original
  })
})

/**
 * 挂载点：`AppShellView` 必须**无条件**渲染它。
 *
 * 用户在 2026-12-06 把范围压到最小：「不管到哪个页面，这个按钮都在」。所以这里判两件事——
 * 那一行还在、且它上面没有被套进任何「按页面 kind 藏起来」的条件里。
 */
describe('AppShellView 的挂载点', () => {
  const source = readFileSync(join(__dirname, 'AppShellView.tsx'), 'utf8')

  it('mounts ShellAgentDock inside the page body, once', () => {
    expect(source.match(/<ShellAgentDock\b/g) ?? []).toHaveLength(1)
    // 在 `.page-body` 里：那一层是全仓唯一「所有页面共用」的节点。
    const bodyIndex = source.indexOf('className="page-body"')
    expect(bodyIndex).toBeGreaterThan(-1)
    expect(source.indexOf('<ShellAgentDock')).toBeGreaterThan(bodyIndex)
  })

  it('does not wrap it in a page-kind condition', () => {
    // 用户要的是每一页都在：出现「按 nav 键判断要不要渲染」就是把它改回了例外表。
    expect(source).not.toMatch(/activeNavKey\s*===\s*'settings'\s*\n\s*\?\s*null/s)
  })
})
