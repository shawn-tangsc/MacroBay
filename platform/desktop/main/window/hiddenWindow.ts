/**
 * 平台隐藏窗口工厂：`show:false`、共享安全基线、新窗口与页面导航一律拒、不节流。
 *
 * 全仓 `new BrowserWindow` 只允许出现在少数几处；离屏截图与无头读页面**共用**这一个构造点，
 * 不再各长一套窗口生命周期。调用方只声明尺寸、底色、preload 与内存分区，不碰 Electron 选项。
 *
 * 内存分区必须**不带 `persist:` 前缀**：进程内复用 cookie，退出即清，不落盘、不带读者登录态。
 *
 * 工厂契约：`new BrowserWindow()` 之后、返回之前抛错必须自行销毁再抛——调用方拿不到窗口，
 * 也就无法回收它。
 */

import { BrowserWindow } from 'electron'

import { SECURE_WINDOW_PREFERENCE_BASELINE } from '../../window/createMainWindow'

export type HiddenWindowOptions = Readonly<{
  preload?: string
  /** 内存分区名（不带 `persist:`）；缺省用默认会话。 */
  partition?: string
  width?: number
  height?: number
  backgroundColor?: string
}>

export function createHiddenWindow(options: HiddenWindowOptions = {}): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    ...(options.width === undefined ? {} : { width: options.width }),
    ...(options.height === undefined ? {} : { height: options.height }),
    ...(options.backgroundColor === undefined ? {} : { backgroundColor: options.backgroundColor }),
    webPreferences: {
      ...SECURE_WINDOW_PREFERENCE_BASELINE,
      ...(options.preload === undefined ? {} : { preload: options.preload }),
      ...(options.partition === undefined ? {} : { partition: options.partition }),
      backgroundThrottling: false
    }
  })

  try {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }

  return window
}
