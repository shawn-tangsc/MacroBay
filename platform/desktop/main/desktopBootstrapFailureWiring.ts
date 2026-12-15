import { BrowserWindow, app } from 'electron'

import { showBootFailurePage } from './bootFailureWindow'
import { describeBootstrapReason, reportDesktopBootstrapFailure } from './desktopBootstrapFailure'
import { getPlatformLog } from './composition/platformCore'
import type { BootFailureDetail } from './failurePresentation'

/**
 * Owner: platform/desktop/main。`desktopBootstrapFailure` 的 Electron 接线：入口只调这一个函数。
 *
 * 两条约定：
 *  - 日志走 `getPlatformLog()`（`createPlatformCore` 装配时登记的那一个写入器），**不另开写入器**；
 *  - 有主窗就显示在主窗上，没有（或刚好关掉）就开一个只显示失败页的最小窗口——
 *    `webPreferences` 按最小暴露来，这个页只是 data: URL，不需要任何渲染侧能力。
 */

/** 失败窗的引用：不持住会被 GC 掉，窗口会自己消失。 */
let failureWindow: BrowserWindow | null = null

function openFailureWindow(detail: BootFailureDetail): void {
  const window = new BrowserWindow({
    width: 900,
    height: 640,
    show: true,
    title: app.getName(),
    webPreferences: {
      // 失败页是 data: URL，一行脚本都不需要；这里多给一项能力都是白给。
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  failureWindow = window
  window.once('closed', () => {
    if (failureWindow === window) failureWindow = null
  })
  showBootFailurePage(window, detail)
}

/** 兜底路径自己的失败只记录，不再抛（抛回去又是一个未处理的 rejection）。 */
function reportSecondaryFailure(what: 'log' | 'show-page' | 'open-window', error: unknown): void {
  const message = describeBootstrapReason(error)
  try {
    getPlatformLog().log('error', 'app.desktop-bootstrap-failed.secondary', { what, message })
  } catch {
    // 日志口也不可用时只能落控制台：这一段本身不许再抛。
    console.error(`desktop-bootstrap-failed.secondary ${what}: ${message}`)
  }
}

/**
 * 入口的 `.catch` 调它：写一条 `app.desktop-bootstrap-failed`，并把启动失败页显示给用户。
 * 返回失败详情只给测试与日志对账用，入口不用它。
 */
export function reportDesktopBootstrapFailureOnStartup(error: unknown): BootFailureDetail {
  return reportDesktopBootstrapFailure(error, {
    log: (level, event, fields) => getPlatformLog().log(level, event, fields),
    windows: () => BrowserWindow.getAllWindows(),
    showFailurePage: (window, detail) => showBootFailurePage(window, detail),
    openFailureWindow,
    reportSecondaryFailure
  })
}
