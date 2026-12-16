import { BrowserWindow, nativeTheme } from 'electron'

import { resolveWindowBackgroundColor } from '@platform/ui/theme/windowTheme'

export type AgentWindowCreateInput = Readonly<{
  title: string
  partition: string
  /** 导航白名单：只放行当前 DSH 回环同源（端口由输入决定）。 */
  isAllowedUrl: (url: string) => boolean
}>

/**
 * Agent 独立窗口的**唯一构造点**（方案 §3.1 安全四条）。
 *
 * - 不给 preload、不开 Node、sandbox + contextIsolation；
 * - 外链 window.open 一律拒；will-navigate 只放行回环同源，其余一律 preventDefault；
 * - 展示时机由控制器掌握（show:false，ready-to-show 后再 show，避免白闪）。
 * 全仓只准这里 new BrowserWindow 承载 agent 框架界面（独立窗口批的守卫会扫）。
 */
export function createAgentWindow(input: AgentWindowCreateInput): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    width: 1180,
    height: 812,
    minWidth: 900,
    minHeight: 600,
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
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event, url) => {
      if (!input.isAllowedUrl(url)) event.preventDefault()
    })
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
  return window
}
