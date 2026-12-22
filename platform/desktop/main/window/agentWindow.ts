import { BrowserWindow, nativeTheme } from 'electron'

import { resolveWindowBackgroundColor } from '@platform/ui/theme/windowTheme'
import {
  AGENT_WINDOW_DEFAULT_HEIGHT,
  AGENT_WINDOW_DEFAULT_WIDTH,
  AGENT_WINDOW_MIN_HEIGHT,
  AGENT_WINDOW_MIN_WIDTH,
  type AgentWindowBounds
} from './agentWindowState'

export type AgentWindowCreateInput = Readonly<{
  title: string
  partition: string
  /** 导航白名单：只放行当前 DSH 回环同源（端口由输入决定）。 */
  isAllowedUrl: (url: string) => boolean
  /** 外链出口（只对 http(s) 生效）：缺省时外链只被拦下，不打开任何东西。 */
  openExternal?: (url: string) => void
  /** 上次的位置尺寸（缺省用默认尺寸）；x/y 缺省时由系统摆放。 */
  bounds?: Partial<AgentWindowBounds> & Pick<AgentWindowBounds, 'width' | 'height'>
  /** 最小尺寸（缺省 900×600）：小屏时控制器按该屏工作区收紧，工厂与夹取用同一份数字。 */
  minWidth?: number
  minHeight?: number
}>

export type AgentWindowNavigationContents = Readonly<{
  setWindowOpenHandler: (handler: (details: { url: string }) => { action: 'deny' }) => void
  on: (event: 'will-navigate', listener: (event: { preventDefault: () => void }, url: string) => void) => unknown
}>

/**
 * 独立窗口的导航与外链策略（从浏览器里拆出来，用例能无 Electron 跑）：
 * - `window.open` 一律 deny，指向非白名单的 http(s) 交给外链出口（系统浏览器），不新开窗；
 * - `will-navigate` 只放行回环同源，其余 preventDefault 并同样交给外链出口；
 * - 非 http(s)（file:/javascript: 等）一律只拦不打开。
 */
export function wireAgentWindowNavigation(
  contents: AgentWindowNavigationContents,
  input: Readonly<{ isAllowedUrl: (url: string) => boolean; openExternal?: (url: string) => void }>
): void {
  const openExternal = (url: string): void => {
    if (input.openExternal === undefined) return
    if (!/^https?:\/\//i.test(url)) return
    input.openExternal(url)
  }
  contents.setWindowOpenHandler((details) => {
    if (!input.isAllowedUrl(details.url)) openExternal(details.url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (input.isAllowedUrl(url)) return
    event.preventDefault()
    openExternal(url)
  })
}

export type AgentWindowTitleContents = Readonly<{
  on: (
    event: 'page-title-updated',
    listener: (event: { preventDefault: () => void }, title: string) => void
  ) => unknown
}>

/**
 * 窗口标题固定在平台给的标题上：DSH 页面自己的 HTML `<title>` 是 「DS Bot」，页面加载后会触发
 * `page-title-updated` 覆盖 `BrowserWindow({ title })`（主仓其他窗口同样踩过）。阻止默认行为并
 * 强制回我们的标题——标题由平台按当前语言决定，不由 DSH 页面决定。
 */
export function pinAgentWindowTitle(
  contents: AgentWindowTitleContents,
  title: string,
  setTitle: (title: string) => void
): void {
  contents.on('page-title-updated', (event) => {
    event.preventDefault()
    setTitle(title)
  })
}

/**
 * Agent 独立窗口的**唯一构造点**（方案 §3.1 安全四条）。
 *
 * - 不给 preload、不开 Node、sandbox + contextIsolation；
 * - 外链 window.open 一律拒、will-navigate 只放行回环同源；被拦的 http(s) 改交系统浏览器，
 *   不新开窗、也不让窗口跳走（`wireAgentWindowNavigation`）；
 * - 展示时机由控制器掌握（show:false，ready-to-show 后再 show，避免白闪）。
 * 全仓只准这里 new BrowserWindow 承载 agent 框架界面（独立窗口批的守卫会扫）。
 */
export function createAgentWindow(input: AgentWindowCreateInput): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    width: Math.round(input.bounds?.width ?? AGENT_WINDOW_DEFAULT_WIDTH),
    height: Math.round(input.bounds?.height ?? AGENT_WINDOW_DEFAULT_HEIGHT),
    ...(input.bounds?.x === undefined ? {} : { x: Math.round(input.bounds.x) }),
    ...(input.bounds?.y === undefined ? {} : { y: Math.round(input.bounds.y) }),
    minWidth: input.minWidth ?? AGENT_WINDOW_MIN_WIDTH,
    minHeight: input.minHeight ?? AGENT_WINDOW_MIN_HEIGHT,
    backgroundColor: resolveWindowBackgroundColor(nativeTheme.shouldUseDarkColors),
    title: input.title,
    autoHideMenuBar: true,
    webPreferences: {
      partition: input.partition,
      // 刻意不传 preload：DSH 是独立产品，不拿我们的 IPC 面。
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  })
  try {
    window.setMenuBarVisibility(false)
    window.setTitle(input.title)
    pinAgentWindowTitle(
      window.webContents as unknown as AgentWindowTitleContents,
      input.title,
      (value) => window.setTitle(value)
    )
    wireAgentWindowNavigation(window.webContents as unknown as AgentWindowNavigationContents, {
      isAllowedUrl: input.isAllowedUrl,
      ...(input.openExternal === undefined ? {} : { openExternal: input.openExternal })
    })
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
  return window
}
