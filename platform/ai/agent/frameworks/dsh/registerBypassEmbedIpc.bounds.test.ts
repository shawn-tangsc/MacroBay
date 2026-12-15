import { describe, expect, it, vi } from 'vitest'

import { IpcChannels } from '@platform/desktop/ipc/channels.ts'
import { registerBypassEmbedIpc } from './registerBypassEmbedIpc.ts'
import type { BypassEmbedHost } from '@platform/desktop/main/bypassEmbed/bypassEmbedHost.ts'

/**
 * 「页面被隐藏」这件事必须能从渲染层传到主进程。
 *
 * 2026-12-04 真机 bug：从 AI（直连）切到情报，正文切不回去——原生子视图还浮在上面。
 * 根因是 0×0 的矩形在 IPC 这一层被当成坏数据丢掉，主进程永远收不到「收起视图」。
 * 这条用例钉住的就是那个入口：**0×0 必须原样交给 host**。
 */
function harness() {
  const host = {
    attach: vi.fn(async () => ({ status: 'ready' as const })),
    setBounds: vi.fn(),
    detach: vi.fn(),
    retry: vi.fn(async () => ({ status: 'ready' as const })),
    status: vi.fn(() => ({ status: 'ready' as const })),
    focus: vi.fn(async () => ({ status: 'enabled' as const })),
    dispose: vi.fn()
  } satisfies BypassEmbedHost
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const window = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), webContents: {} }
  registerBypassEmbedIpc(
    {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
      on: () => undefined
    } as never,
    { getMainWindow: () => window as never, getHost: () => host }
  )
  const invoke = (channel: string, ...args: unknown[]): unknown => {
    const handler = handlers.get(channel)
    if (handler === undefined) throw new Error(`未注册的通道: ${channel}`)
    return handler({ sender: window.webContents }, ...args)
  }
  return { host, invoke }
}

describe('旁路 IPC：尺寸上报', () => {
  it('0×0 原样交给 host（页面被隐藏 → 收起视图）', () => {
    const { host, invoke } = harness()
    invoke(IpcChannels.bypassEmbedSetBounds, { x: 0, y: 0, width: 0, height: 0 })
    expect(host.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 0, height: 0 })
  })

  it('正常尺寸也照传', () => {
    const { host, invoke } = harness()
    invoke(IpcChannels.bypassEmbedSetBounds, { x: 10, y: 20, width: 900, height: 700 })
    expect(host.setBounds).toHaveBeenCalledWith({ x: 10, y: 20, width: 900, height: 700 })
  })

  it('负数 / 非数字仍然丢掉（不放宽成「什么都能传」）', () => {
    const { host, invoke } = harness()
    invoke(IpcChannels.bypassEmbedSetBounds, { x: 0, y: 0, width: -5, height: 10 })
    invoke(IpcChannels.bypassEmbedSetBounds, { x: 0, y: 0, width: Number.NaN, height: 10 })
    expect(host.setBounds).not.toHaveBeenCalled()
  })
})
