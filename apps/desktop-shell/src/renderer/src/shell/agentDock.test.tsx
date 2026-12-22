// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellAgentDock } from './agentDock'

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
  vi.useRealTimers()
  document.body.replaceChildren()
})

beforeEach(() => {
  document.body.replaceChildren()
  ;(window as unknown as { platform: Record<string, unknown> }).platform = {
    agentWindow: { open: vi.fn(async () => ({ status: 'open' })), status: vi.fn(async () => ({ status: 'idle' })), retry: vi.fn(async () => ({ status: 'open' })) }
  }
})

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(
      <ShellAgentDock
        label="小道童一卦"
        labelKey="nav.chief"
        statusLabels={{
          starting: '小道童正在启动',
          open: '小道童已打开',
          failed: '小道童启动失败，点按重试'
        }}
      />
    )
  })
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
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
    // `DshDrawer` 关闭时按这个属性回焦，缺了就是静默把焦点丢回 body。
    expect(button?.getAttribute('aria-label')).toBe('小道童一卦')
  })

  it('opens the standalone agent window when clicked', async () => {
    await mount()
    const open = (window as unknown as { platform: { agentWindow: { open: ReturnType<typeof vi.fn> } } }).platform.agentWindow.open
    await act(async () => dockButton()?.click())
    expect(open).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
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

/**
 * 「有新东西」来自通知中心的未读事实（角标、抽屉、这颗钮必须同源），而且必须是**边沿**：
 * 未读 0 → >0 浮一次；一直 > 0 的期间再来一条不算新的一次（否则钮会一直抖）。
 */
describe('ShellAgentDock：未读 0 → >0 的边沿', () => {
  const listeners: Array<() => void> = []
  let unread = 0

  beforeEach(() => {
    unread = 0
    listeners.length = 0
    const platform = (window as unknown as { platform?: Record<string, unknown> }).platform ?? {}
    ;(window as unknown as { platform: Record<string, unknown> }).platform = {
      ...platform,
      notifications: {
        list: async () => ({ items: [], total: 0, page: 1, pageSize: 20 }),
        getUnreadState: async () => ({ unread }),
        markAllRead: async () => ({ unread: 0 }),
        deleteRead: async () => ({ deleted: 0 }),
        markRead: async (id: string) => ({ id, state: 'read' }),
        onChanged: (callback: () => void) => {
          listeners.push(callback)
          return () => undefined
        }
      }
    }
  })

  async function notify(next: number): Promise<void> {
    unread = next
    await act(async () => {
      for (const listener of listeners) listener()
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('pulses once for one new thing, not once per further record', async () => {
    await mount()
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(false)

    await notify(1)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(true)
    await act(async () => {
      dockButton()!.dispatchEvent(new Event('animationend', { bubbles: true }))
    })
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(false)

    // 同一次未读期间又来一条：数值变了，但不是「有新东西」的边沿，不许再浮。
    await notify(2)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(false)

    // 归零后再升，才是新的一次。
    await notify(0)
    await notify(1)
    expect(dockButton()?.hasAttribute('data-pulse')).toBe(true)
  })
})

describe('ShellAgentDock：浮钮四态', () => {
  type AgentWindowApi = {
    open: ReturnType<typeof vi.fn>
    status: ReturnType<typeof vi.fn>
    retry: ReturnType<typeof vi.fn>
  }

  function api(): AgentWindowApi {
    return (window as unknown as { platform: { agentWindow: AgentWindowApi } }).platform.agentWindow
  }

  it('启动中：显示忙碌指示与读屏名，并在打开请求未回来时不重复触发', async () => {
    let resolveOpen: (value: { status: 'open' }) => void = () => undefined
    api().open.mockImplementation(() => new Promise((resolve) => { resolveOpen = resolve }))
    await mount()

    await act(async () => dockButton()?.click())
    expect(api().open).toHaveBeenCalledTimes(1)
    const button = dockButton()
    expect(button?.getAttribute('data-state')).toBe('starting')
    expect(button?.getAttribute('aria-busy')).toBe('true')
    expect(button?.getAttribute('aria-label')).toBe('小道童正在启动')
    expect(button?.querySelector('.loading-spinner')).not.toBeNull()

    await act(async () => dockButton()?.click())
    expect(api().open).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveOpen({ status: 'open' })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(dockButton()?.getAttribute('data-state')).toBe('open')
    expect(dockButton()?.getAttribute('aria-label')).toBe('小道童已打开')
  })

  it('未开态由 status 同步回来；已开态有可见区分', async () => {
    api().status.mockResolvedValue({ status: 'open' })
    await mount()
    expect(dockButton()?.getAttribute('data-state')).toBe('open')
    expect(dockButton()?.getAttribute('aria-label')).toBe('小道童已打开')
  })

  it('失败态：读屏名说可重试，点击走 retry 而不是 open', async () => {
    api().status.mockResolvedValue({ status: 'failed' })
    api().retry.mockResolvedValue({ status: 'open' })
    await mount()

    expect(dockButton()?.getAttribute('data-state')).toBe('failed')
    expect(dockButton()?.getAttribute('aria-label')).toBe('小道童启动失败，点按重试')
    await act(async () => dockButton()?.click())
    expect(api().retry).toHaveBeenCalledTimes(1)
    expect(api().open).not.toHaveBeenCalled()
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(dockButton()?.getAttribute('data-state')).toBe('open')
  })
})

describe('ShellAgentDock：starting 期间轮询状态', () => {
  type AgentWindowApi = {
    open: ReturnType<typeof vi.fn>
    status: ReturnType<typeof vi.fn>
    retry: ReturnType<typeof vi.fn>
  }

  function api(): AgentWindowApi {
    return (window as unknown as { platform: { agentWindow: AgentWindowApi } }).platform.agentWindow
  }

  it('mount 读到 starting 后轮询到 open：按钮转 open 并停止轮询', async () => {
    vi.useFakeTimers()
    api().status
      .mockResolvedValueOnce({ status: 'starting' })
      .mockResolvedValue({ status: 'open' })
    await mount()
    expect(dockButton()?.getAttribute('data-state')).toBe('starting')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(dockButton()?.getAttribute('data-state')).toBe('open')
    expect(dockButton()?.getAttribute('aria-label')).toBe('小道童已打开')
    const callsAtOpen = api().status.mock.calls.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(api().status.mock.calls.length).toBe(callsAtOpen)
  })

  it('轮询读到 failed：显示失败态，点击走 retry 而不是 open', async () => {
    vi.useFakeTimers()
    api().status
      .mockResolvedValueOnce({ status: 'starting' })
      .mockResolvedValue({ status: 'failed', reason: 'load-failed' })
    api().retry.mockResolvedValue({ status: 'open' })
    await mount()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(dockButton()?.getAttribute('data-state')).toBe('failed')
    expect(dockButton()?.getAttribute('aria-label')).toBe('小道童启动失败，点按重试')

    await act(async () => dockButton()?.click())
    expect(api().retry).toHaveBeenCalledTimes(1)
    expect(api().open).not.toHaveBeenCalled()
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(dockButton()?.getAttribute('data-state')).toBe('open')
  })

  it('长时间停在 starting（30s）落失败态且可重试', async () => {
    vi.useFakeTimers()
    api().status.mockResolvedValue({ status: 'starting' })
    api().retry.mockResolvedValue({ status: 'open' })
    await mount()
    expect(dockButton()?.getAttribute('data-state')).toBe('starting')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(dockButton()?.getAttribute('data-state')).toBe('failed')

    await act(async () => dockButton()?.click())
    expect(api().retry).toHaveBeenCalledTimes(1)
  })

  it('unmount 清除轮询定时器', async () => {
    vi.useFakeTimers()
    api().status.mockResolvedValue({ status: 'starting' })
    await mount()
    const beforeUnmount = api().status.mock.calls.length
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(api().status.mock.calls.length).toBe(beforeUnmount)
  })

  it('idle 不轮询', async () => {
    api().status.mockResolvedValue({ status: 'idle' })
    await mount()
    // idle 态宿主不写 data-state（属性只给 starting/open/failed 三态）。
    expect(dockButton()?.getAttribute('data-state')).toBeNull()
    expect(dockButton()?.getAttribute('aria-label')).toBe('小道童一卦')
    expect(api().status).toHaveBeenCalledTimes(1)
    // 轮询间隔 500ms：等过一个周期仍只有挂载那次同步。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    expect(api().status).toHaveBeenCalledTimes(1)
  })
})
