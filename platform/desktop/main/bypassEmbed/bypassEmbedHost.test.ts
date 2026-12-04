import { describe, expect, it, vi } from 'vitest'

import type { BypassEmbedProcess, BypassEmbedState } from './bypassEmbedProcess'
import { createBypassEmbedHost, isUsableBoundsRect, isUsableRect } from './bypassEmbedHost'

/**
 * 「切走要收起、切回要挂上」的机械判据（2026-12-04 真机 bug）。
 *
 * 页签宿主不卸载非活动页，只把容器 `hidden` 起来 ⇒ 容器矩形的宽高变成 0。所以：
 *  - 0×0 必须能一路传到主进程（`isUsableBoundsRect` 放行，`isUsableRect` 仍只用于 attach）；
 *  - 收到 0×0 时视图要 `setVisible(false)`，而不是被挪到别处继续浮着；
 *  - 切回来时按**新**矩形重排，不是沿用旧边界；
 *  - 视图不销毁（进程与会话都不重启）。
 */
function fakeWindow(width = 1200, height = 800) {
  const children: unknown[] = []
  return {
    contentView: {
      addChildView: vi.fn((view: unknown) => { children.push(view) }),
      removeChildView: vi.fn((view: unknown) => {
        const index = children.indexOf(view)
        if (index >= 0) children.splice(index, 1)
      })
    },
    getContentBounds: () => ({ x: 0, y: 0, width, height }),
    children
  }
}

function fakeView() {
  return {
    webContents: {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      insertCSS: vi.fn(async () => 'css-key'),
      removeInsertedCSS: vi.fn(async () => undefined),
      loadURL: vi.fn(async () => undefined),
      close: vi.fn()
    },
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 })
  }
}

function readyProcess(): BypassEmbedProcess {
  const state: BypassEmbedState = { status: 'ready', url: 'http://127.0.0.1:5000/?token=t', port: 5000 }
  return {
    state: () => state,
    start: async () => state,
    restart: async () => state,
    stop: async () => undefined,
    dispose: () => undefined
  }
}

describe('视图随可见性收起与挂回', () => {
  it('0×0 允许上报；宽高必须非负（attach 仍要求为正）', () => {
    expect(isUsableBoundsRect({ x: 0, y: 0, width: 0, height: 0 })).toBe(true)
    expect(isUsableBoundsRect({ x: 0, y: 0, width: -1, height: 10 })).toBe(false)
    expect(isUsableRect({ x: 0, y: 0, width: 0, height: 0 })).toBe(false)
  })

  it('拿到 0×0 → setVisible(false)（不是挪到屏幕外）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    expect(view.setVisible).toHaveBeenLastCalledWith(true)

    host.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
  })

  it('切回来按新矩形重排（不沿用旧边界），视图没被销毁', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    host.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    host.setBounds({ x: 5, y: 6, width: 640, height: 480 })

    expect(view.setVisible).toHaveBeenLastCalledWith(true)
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 5, y: 6, width: 640, height: 480 })
    // 只加过一次子视图、从未移除：切走切回不等于销毁重建。
    expect(window.contentView.addChildView).toHaveBeenCalledTimes(1)
    expect(window.contentView.removeChildView).not.toHaveBeenCalled()
  })

  it('尺寸超过窗口内容区时夹住（不会画到页头/侧栏上）', async () => {
    const window = fakeWindow(800, 600)
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 10, width: 5000, height: 5000 })
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 10, y: 10, width: 790, height: 590 })
  })

  it('detach 才从窗口摘掉（离开页面时）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })
    host.detach()
    expect(window.contentView.removeChildView).toHaveBeenCalledTimes(1)
  })
})
