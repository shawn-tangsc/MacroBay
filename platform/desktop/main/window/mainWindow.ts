import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'

import { markBoot } from '../../window/bootMarks'

import { wireRendererProcessDiagnostics, type RendererProcessDiagnosticEvent } from '../../window/rendererProcessDiagnostics'
import { wireRendererSendGuard } from '../../window/safeRendererSend'
import { wireWindowChromeState } from '../../window/windowChrome'
import { AGENT_WINDOW_SAVE_DEBOUNCE_MS } from './agentWindowState'
import type { WindowPlacement } from '../../../settings/schema/appSettings'

/**
 * 主窗的持有与接线：建窗、窗口事件、两个取窗口函数。
 *
 * 顺序是这一步的全部意义：建窗 → 发送守卫 → 渲染进程诊断 → 标题栏广播 → `closed` 清引用；
 * 「加载渲染器 → 登记 workspace → 挂载 workspace」是**第二个时机**（产品 seal 之后），所以拆成
 * `createAndWire()` 与 `loadAndMount()` 两个入口，bootstrap 先建窗、后挂载，`activate` 走完整条
 * `createAndLoad()`。谁把它们合成一个函数，主窗的加载时机就会被提前。
 *
 * 不碰的方案点（受保护接缝）：scheme 特权注册、单实例锁、应用名与 `userData` 的读取时机——这些都留在
 * `app.ts` 的启动入口，本模块连看都不看。
 */
export type MainWindowHostPorts = Readonly<{
  createWindow: () => Promise<BrowserWindow>
  loadRenderer: (window: BrowserWindow) => Promise<void>
  logRendererEvent: (event: RendererProcessDiagnosticEvent) => void
  /** 工作区组合体只在产品注册 seal 之后存在；没有它时加载完就结束。 */
  getWorkspace: () => Readonly<{
    registerMainWindow: (input: { webContentsId: number }) => void
    attachMainWindow: (input: { webContentsId: number }) => void
  }> | null
  onClosed?: () => void
  /** 位置尺寸变化去抖后写回（主窗与独立窗口同一口径）；缺省不记忆。 */
  savePlacement?: (placement: WindowPlacement) => void
  /** 当前实际 bounds 落在哪块屏（用于保存 displayId）。 */
  displayIdFor?: (bounds: { x: number; y: number; width: number; height: number }) => number | undefined
}>

export type MainWindowHost = Readonly<{
  getMainWindow: () => BrowserWindow | null
  /** 自绘标题栏窗口按钮的唯一目标：发起调用的那个窗口。 */
  resolveInvokingWindow: (event: IpcMainInvokeEvent) => BrowserWindow | null
  /** 建窗并接窗口事件（不加载渲染器）。 */
  createAndWire: () => Promise<BrowserWindow>
  /** 产品 seal 之后：加载渲染器 → 登记并挂载工作区。 */
  loadAndMount: () => Promise<void>
  /** `activate` 且没有其它窗口时的完整重建。 */
  createAndLoad: () => Promise<void>
}>

export function createMainWindowHost(ports: MainWindowHostPorts): MainWindowHost {
  let current: BrowserWindow | null = null

  function getMainWindow(): BrowserWindow | null {
    return current && !current.isDestroyed() ? current : null
  }

  function resolveInvokingWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
    const window = BrowserWindow.fromWebContents(event.sender)
    return window && !window.isDestroyed() ? window : null
  }

  function wireWindowEvents(window: BrowserWindow): void {
    wireRendererSendGuard(window)
    wireRendererProcessDiagnostics(window, { logEvent: ports.logRendererEvent })
    // 自绘标题栏：最大化/还原事实（主窗与独立窗共用同一条广播，见 `window/windowChrome.ts`）
    wireWindowChromeState(window)
    let placementTimer: ReturnType<typeof setTimeout> | null = null
    const clearPlacementTimer = (): void => {
      if (placementTimer !== null) {
        clearTimeout(placementTimer)
        placementTimer = null
      }
    }
    const samplePlacement = (): WindowPlacement | null => {
      try {
        const maximized = window.isMaximized()
        const current = window.getBounds()
        const bounds = (maximized ? window.getNormalBounds() : undefined) ?? current
        if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return null
        if (bounds.width <= 0 || bounds.height <= 0) return null
        const displayId = ports.displayIdFor?.(current)
        return {
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(bounds.width),
          height: Math.round(bounds.height),
          maximized,
          ...(displayId === undefined ? {} : { displayId })
        }
      } catch {
        return null
      }
    }
    const flushPlacement = (): void => {
      clearPlacementTimer()
      if (ports.savePlacement === undefined || window.isDestroyed()) return
      const placement = samplePlacement()
      if (placement === null) return
      try {
        ports.savePlacement(placement)
      } catch {
        /* 记位置失败不影响窗口本身 */
      }
    }
    const schedulePlacementSave = (): void => {
      if (ports.savePlacement === undefined) return
      clearPlacementTimer()
      placementTimer = setTimeout(flushPlacement, AGENT_WINDOW_SAVE_DEBOUNCE_MS)
    }
    if (ports.savePlacement !== undefined) {
      window.on('move', schedulePlacementSave)
      window.on('moved', schedulePlacementSave)
      window.on('resize', schedulePlacementSave)
      window.on('resized', schedulePlacementSave)
      window.on('close', flushPlacement)
    }
    window.on('closed', () => {
      clearPlacementTimer()
      current = null
      ports.onClosed?.()
    })
  }

  async function createAndWire(): Promise<BrowserWindow> {
    const window = await ports.createWindow()
    current = window
    wireWindowEvents(window)
    return window
  }

  async function loadAndMount(): Promise<void> {
    const window = getMainWindow()
    if (!window) return
    await ports.loadRenderer(window)
    // 纯观测：渲染器文档加载完成（首帧与数据就绪由渲染层自己打点）。
    markBoot('renderer-loaded')
    const workspace = ports.getWorkspace()
    if (!workspace) return
    // workspace：重建的主窗同样要登记并在加载后挂载，否则它的 workspace IPC 会被 not-owner 拒绝
    workspace.registerMainWindow({ webContentsId: window.webContents.id })
    workspace.attachMainWindow({ webContentsId: window.webContents.id })
  }

  async function createAndLoad(): Promise<void> {
    await createAndWire()
    await loadAndMount()
  }

  return { getMainWindow, resolveInvokingWindow, createAndWire, loadAndMount, createAndLoad }
}
