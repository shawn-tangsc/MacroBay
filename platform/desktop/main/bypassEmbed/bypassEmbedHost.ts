import { WebContentsView } from 'electron'
import type { BrowserWindow } from 'electron'

import { BYPASS_EMBED_BRAND_CSS } from './bypassEmbedAppearance'
import { BYPASS_EMBED_MENU_CSS, BYPASS_EMBED_MENU_PROBE_JS, BYPASS_EMBED_PROBE_PREFIX } from './bypassEmbedMenu'
import { BYPASS_EMBED_TEAM_CSS, BYPASS_EMBED_TEAM_PROBE_JS } from './bypassEmbedTeamShell'
import { createFocusModeController, type FocusModeController } from './bypassEmbedFocusMode'
import { BYPASS_EMBED_BUILTIN_DELETE_CSS, BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS } from './bypassEmbedBuiltInBots'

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
  /** 聚焦模式：抽屉里只留会话；页签要完整界面时撤销。幂等。 */
  focus: (focused: boolean) => Promise<{ status: string }>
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

/**
 * 尺寸上报专用的校验：**允许 0**。
 *
 * 页签宿主把非活动页 `hidden` 起来（不卸载），那块矩形的宽高会变成 0——这正是「这一页现在不可见」
 * 的唯一信号。如果这里也按「宽高必须为正」判，主进程就永远收不到「收起视图」这件事，
 * 原生子视图会一直浮在最上面盖住别的页（2026-12-04 用户真机撞到的那个 bug）。
 */
export function isUsableBoundsRect(rect: unknown): rect is BypassEmbedRect {
  if (typeof rect !== 'object' || rect === null) return false
  const candidate = rect as Record<string, unknown>
  const values = [candidate.x, candidate.y, candidate.width, candidate.height]
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return false
  return (candidate.width as number) >= 0 && (candidate.height as number) >= 0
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

/** 每个 WebContents 一份聚焦模式内核（视图重建后自然换新的一份）。 */
const focusControllers = new WeakMap<object, FocusModeController>()

function focusControllerFor(
  webContents: { insertCSS: (css: string) => Promise<string>; removeInsertedCSS: (key: string) => Promise<void> },
  log?: (event: string, fields?: Record<string, unknown>) => void
): FocusModeController {
  const existing = focusControllers.get(webContents)
  if (existing !== undefined) return existing
  const created = createFocusModeController({
    host: () => ({
      insertCSS: (css) => webContents.insertCSS(css),
      removeInsertedCSS: (key) => webContents.removeInsertedCSS(key)
    }),
    ...(log === undefined ? {} : { log })
  })
  focusControllers.set(webContents, created)
  return created
}

/**
 * 日志里的 url 一律脱敏：去掉查询串里的令牌。
 * （那个地址带一次性 token，写进日志就等于把凭证抄了一份。）
 */
export function sanitizeUrlForLog(url: string): string {
  if (url === '') return ''
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '(unparsable-url)'
  }
}

export function createBypassEmbedHost(input: {
  window: BrowserWindow
  process: BypassEmbedProcess
  /** 具名日志出口（聚焦模式撤销失败要留痕）。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
  /** 测试注入；生产用 `new WebContentsView(...)`。 */
  createView?: () => WebContentsView
}): BypassEmbedHost {
  const createView = input.createView ?? (() =>
    new WebContentsView({
      webPreferences: {
        // 它是独立产品，不该拿到我们的 preload，也不需要 Node。
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    }))

  let view: WebContentsView | null = null
  let attached = false
  let lastRect: BypassEmbedRect | null = null
  // 记「**哪个视图**加载过哪个地址」：只比 url 不比视图，视图被重建后就会跳过 loadURL 得到白视图。
  let loadedView: unknown = null
  let loadedUrl: string | null = null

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
    // 覆盖它的两处界面：品牌（左上角 + 空态）与账号菜单里那两行。失效表现见各自模块头注。
    // 只 insertCSS、不改 DOM：它重渲染也不会把我们的字卷走。
    // 同一份 CSS 只保留一张表：SPA 内导航会反复触发，重注前先摘掉上一次的。
    const overrideCss = `${BYPASS_EMBED_BRAND_CSS}\n${BYPASS_EMBED_MENU_CSS}\n${BYPASS_EMBED_TEAM_CSS}\n${BYPASS_EMBED_BUILTIN_DELETE_CSS}`
    let brandCssKey: string | null = null
    const injectBrand = (): void => {
      const contents = view?.webContents
      if (contents === undefined) return
      const previous = brandCssKey
      brandCssKey = null
      if (previous !== null) void contents.removeInsertedCSS(previous).catch(() => undefined)
      void contents.insertCSS(overrideCss, { cssOrigin: 'user' }).then((key) => { brandCssKey = key }).catch(() => undefined)
    }
    // 结构探针：样式命不中大是不报错的，探针把「菜单结构变了」变成一条日志（见 bypassEmbedMenu 头注）。
    const injectProbe = (): void => {
      // 两份探针各管一套壳：旧壳看 signedOutMenu，新壳（ds-bot 团队形态）看 bt-*。
      for (const probe of [BYPASS_EMBED_MENU_PROBE_JS, BYPASS_EMBED_TEAM_PROBE_JS, BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS]) {
        void view?.webContents.executeJavaScript(probe).catch(() => undefined)
      }
    }
    // 只转发带我们前缀的那条：它自己页面的其它 warning 不进观潮日志。
    view.webContents.on('console-message', (details) => {
      if (details.message.startsWith(BYPASS_EMBED_PROBE_PREFIX)) console.warn(details.message)
    })
    view.webContents.on('did-finish-load', () => { injectBrand(); injectProbe() })
    // 白屏时日志一片安静是最难查的一种。这三个监听把「加载失败 / 渲染进程没了 / 证书错」变成具名日志；
    // url 一律脱敏（去掉 token 查询参数），不带令牌。
    const contents = view.webContents
    contents.on('did-fail-load', ((...args: unknown[]) => {
      const [errorCode, errorDescription, validatedURL] = args as [number?, string?, string?]
      input.log?.('bypass-embed.load-failed', {
        event: 'did-fail-load',
        errorCode: errorCode ?? null,
        description: errorDescription ?? '',
        url: sanitizeUrlForLog(validatedURL ?? '')
      })
    }) as never)
    contents.on('render-process-gone', ((...args: unknown[]) => {
      const [details] = args as [{ reason?: string; exitCode?: number }?]
      input.log?.('bypass-embed.load-failed', {
        event: 'render-process-gone',
        reason: details?.reason ?? 'unknown',
        exitCode: details?.exitCode ?? null
      })
    }) as never)
    contents.on('certificate-error', ((...args: unknown[]) => {
      const [url, error] = args as [string?, string?]
      input.log?.('bypass-embed.load-failed', { event: 'certificate-error', error: error ?? '', url: sanitizeUrlForLog(url ?? '') })
    }) as never)
    view.webContents.on('did-navigate-in-page', injectBrand)
    input.window.contentView.addChildView(view)
    attached = true
  }

  const loadWhenReady = async (): Promise<BypassEmbedStatus> => {
    // **'starting' 不是失败**：子进程正在起时 start() 单飞会让这次调用等同一个 promise；
    // 但万一某条路径拿到了 starting（历史实现里出现过），这里再等一次，绝不把「还没好」当「不来」。
    let state = await input.process.start()
    if (state.status === 'starting') state = await input.process.start()
    if (state.status !== 'ready') {
      return toBypassEmbedStatus(state)
    }
    const needsLoad = view !== null && (loadedView !== view || loadedUrl !== state.url)
    input.log?.('bypass-embed.load', { url: sanitizeUrlForLog(state.url), skipped: !needsLoad })
    if (needsLoad && view !== null) {
      loadedView = view
      loadedUrl = state.url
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
      input.log?.('attach', { x: rect.x, y: rect.y, width: rect.width, height: rect.height })
      let state = await input.process.start()
      if (state.status === 'starting') state = await input.process.start()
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
      loadedView = null
      loadedUrl = null
      return loadWhenReady()
    },
    /** 聚焦模式：抽屉里只留会话（注入第 4 份样式）；页签要完整界面时撤销。幂等。 */
    async focus(focused: boolean) {
      const current = view?.webContents ?? null
      if (current === null) return { status: 'failed: web-contents-unavailable' }
      const controller = focusControllerFor(current, input.log)
      const status = focused ? await controller.enable() : await controller.disable()
      if (status.startsWith('failed:')) {
        // 撤销失败必须留痕：否则页签那边会一直少一栏。
        input.log?.('bypass-embed.focus-failed', { focused, status })
      }
      return { status }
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
      loadedView = null
      loadedUrl = null
      lastRect = null
    }
  }
}
