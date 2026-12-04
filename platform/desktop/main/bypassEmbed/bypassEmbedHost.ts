import type { BrowserWindow, WebContentsView } from 'electron'

import type { BypassEmbedProcess, BypassEmbedState } from './bypassEmbedProcess'

/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 把 DSH 自己的 web 界面挂进主窗的一块矩形里。用 `WebContentsView` **不用 iframe**：
 * 它用 `SameSite=Strict` 的 HttpOnly cookie 鉴权，iframe 从观潮的源去嵌 127.0.0.1 属于跨站，
 * Strict cookie 带不上，会 401 循环（设计稿 §1.1 的实测）。
 *
 * 可逆是硬要求：不 attach 就没有 view、没有子进程；detach 只是把 view 摘掉，**进程不收**
 * （它那边可能还有会话在跑），收进程只在应用退出时。
 */

export type BypassEmbedRect = { x: number; y: number; width: number; height: number }

/** 给渲染层的状态：**不带 url**（url 里有一次性 token，只留在主进程内存里）。 */
export type BypassEmbedStatus = { status: 'idle' | 'starting' | 'ready' | 'failed'; reason?: string }

export type BypassEmbedHost = {
  attach: (rect: BypassEmbedRect) => Promise<BypassEmbedStatus>
  setBounds: (rect: BypassEmbedRect) => void
  detach: () => void
  retry: (rect: BypassEmbedRect) => Promise<BypassEmbedStatus>
  status: () => BypassEmbedStatus
  dispose: () => void
}

export function toBypassEmbedStatus(state: BypassEmbedState): BypassEmbedStatus {
  if (state.status === 'failed') return { status: 'failed', reason: state.reason }
  return { status: state.status }
}

/** 只接受有限数、且宽高为正；坏矩形直接丢弃而不是把 view 摆到负坐标。 */
export function isUsableRect(rect: unknown): rect is BypassEmbedRect {
  if (typeof rect !== 'object' || rect === null) return false
  const candidate = rect as Record<string, unknown>
  const values = [candidate.x, candidate.y, candidate.width, candidate.height]
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return false
  return (candidate.width as number) > 0 && (candidate.height as number) > 0
}

/** 视口是留给我们自己的：它超出的部分不该被画到页头或侧栏上。 */
export function clampRectToWindow(rect: BypassEmbedRect, bounds: { width: number; height: number }): BypassEmbedRect {
  const x = Math.max(0, Math.min(rect.x, bounds.width))
  const y = Math.max(0, Math.min(rect.y, bounds.height))
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(0, Math.round(Math.min(rect.width, bounds.width - x))),
    height: Math.max(0, Math.round(Math.min(rect.height, bounds.height - y)))
  }
}

export function createBypassEmbedHost(input: {
  window: BrowserWindow
  process: BypassEmbedProcess
  /** 测试注入；生产用 `new WebContentsView(...)`。 */
  createView?: () => WebContentsView
}): BypassEmbedHost {
  const createView = input.createView ?? (() => {
    // 拿不到构造器的类型也不打紧：只用到 addChildView / setBounds / webContents。
    const { WebContentsView: View } = require('electron') as typeof import('electron')
    return new View({
      webPreferences: {
        // 它是独立产品，不该拿到我们的 preload，也不需要 Node。
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
  })

  let view: WebContentsView | null = null
  let attached = false
  let lastRect: BypassEmbedRect | null = null
  let lastUrl: string | null = null

  const applyBounds = (rect: BypassEmbedRect): void => {
    if (view === null) return
    const content = input.window.getContentBounds()
    const clamped = clampRectToWindow(rect, { width: content.width, height: content.height })
    lastRect = clamped
    if (clamped.width === 0 || clamped.height === 0) {
      view.setVisible(false)
      return
    }
    view.setVisible(true)
    view.setBounds(clamped)
  }

  const ensureView = async (): Promise<void> => {
    if (view !== null) {
      if (!attached) {
        input.window.contentView.addChildView(view)
        attached = true
      }
      return
    }
    view = createView()
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    input.window.contentView.addChildView(view)
    attached = true
  }

  const loadWhenReady = async (): Promise<BypassEmbedStatus> => {
    const state = await input.process.start()
    if (state.status !== 'ready') {
      return toBypassEmbedStatus(state)
    }
    if (view !== null && lastUrl !== state.url) {
      lastUrl = state.url
      try {
        await view.webContents.loadURL(state.url)
      } catch {
        // 加载失败也要有具名原因：视图里显示「不可用 + 重试」，不是空白。
        return { status: 'failed', reason: 'load-failed' }
      }
    }
    return { status: 'ready' }
  }

  return {
    async attach(rect) {
      lastRect = rect
      const state = await input.process.start()
      if (state.status !== 'ready') return toBypassEmbedStatus(state)
      await ensureView()
      if (lastRect !== null) applyBounds(lastRect)
      return loadWhenReady()
    },
    setBounds(rect) {
      lastRect = rect
      if (view === null || !attached) return
      applyBounds(rect)
    },
    detach() {
      if (view === null || !attached) return
      input.window.contentView.removeChildView(view)
      attached = false
    },
    async retry(rect) {
      lastRect = rect
      const state = await input.process.restart()
      if (state.status !== 'ready') return toBypassEmbedStatus(state)
      await ensureView()
      if (lastRect !== null) applyBounds(lastRect)
      lastUrl = null
      return loadWhenReady()
    },
    status() {
      if (!attached) return { status: 'idle' }
      return toBypassEmbedStatus(input.process.state())
    },
    dispose() {
      if (view !== null && attached) {
        input.window.contentView.removeChildView(view)
        attached = false
      }
      view?.webContents.close()
      view = null
      lastUrl = null
      lastRect = null
    }
  }
}
