/**
 * Agent 独立窗口的单实例状态机（方案 §3.2）。
 *
 * 状态：idle → starting（起 DSH，可能十几秒）→ opening（建窗/清 cookie/load）→ open。
 * 连点只会有一个窗口：opening 期间共享同一个 promise，已开时只 focus。
 * 用户关窗 = 销毁 webContents，但**不杀 DSH 子进程**（会话与后台任务在子进程里）；
 * 应用退出才 dispose 窗口，子进程退出归 composition。
 */

import type { WindowPlacement } from '../../../settings/schema/appSettings'
import {
  AGENT_WINDOW_MIN_HEIGHT,
  AGENT_WINDOW_MIN_WIDTH,
  AGENT_WINDOW_SAVE_DEBOUNCE_MS,
  resolveAgentWindowPlacement,
  type AgentWindowBounds,
  type AgentWindowWorkArea
} from './agentWindowState'

export type AgentWindowProcessState = Readonly<{
  status: 'idle' | 'starting' | 'ready' | 'failed'
  url?: string
  port?: number
  reason?: string
}>

export type AgentWindowStatus = Readonly<{
  status: 'idle' | 'starting' | 'open' | 'failed'
  reason?: string
}>

export type AgentWindowContentsLike = Readonly<{
  loadURL: (url: string) => Promise<void>
  on: (event: string, listener: (...args: never[]) => void) => unknown
}>

export type AgentWindowLike = Readonly<{
  webContents: AgentWindowContentsLike
  show: () => void
  focus: () => void
  restore?: () => void
  isMinimized?: () => boolean
  getBounds?: () => AgentWindowBounds
  getNormalBounds?: () => AgentWindowBounds
  isMaximized?: () => boolean
  maximize?: () => void
  destroy: () => void
  isDestroyed: () => boolean
  once: (event: string, listener: (...args: never[]) => void) => unknown
  on: (event: string, listener: (...args: never[]) => void) => unknown
}>

export type AgentWindowControllerDeps = Readonly<{
  createWindow: (input: Readonly<{
    title: string
    partition: string
    isAllowedUrl: (url: string) => boolean
    bounds?: Partial<AgentWindowBounds> & Pick<AgentWindowBounds, 'width' | 'height'>
    minWidth: number
    minHeight: number
  }>) => AgentWindowLike
  getTitle: () => string | Promise<string>
  getPartition: () => string
  getProcessState: () => AgentWindowProcessState
  startProcess: () => Promise<AgentWindowProcessState>
  restartProcess: () => Promise<AgentWindowProcessState>
  getModelReady?: () => Promise<boolean>
  clearLoopbackCookies?: (contents: AgentWindowContentsLike) => Promise<number>
  decorate?: (contents: AgentWindowContentsLike) => void
  /** 上次关闭时的位置尺寸（读不到按没存过处理）。 */
  loadPlacement?: () => WindowPlacement | null | Promise<WindowPlacement | null>
  /** 位置尺寸变化去抖后写回；缺省不记忆。 */
  savePlacement?: (placement: WindowPlacement) => void
  /** 当前所有屏的工作区与主屏（来自 electron screen）；缺省时不做越界夹取。 */
  workAreas?: () => { workAreas: readonly AgentWindowWorkArea[]; primary: AgentWindowWorkArea }
  /** 当前实际 bounds 落在哪块屏（用于保存 displayId）；缺省不存 displayId。 */
  displayIdFor?: (bounds: AgentWindowBounds) => number | undefined
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

export type AgentWindowController = Readonly<{
  open: () => Promise<AgentWindowStatus>
  status: () => AgentWindowStatus
  retry: () => Promise<AgentWindowStatus>
  focus: () => boolean
  dispose: () => void
}>

function portOf(state: AgentWindowProcessState): number | undefined {
  if (state.port !== undefined) return state.port
  if (state.url === undefined) return undefined
  try {
    const parsed = new URL(state.url)
    return parsed.port === '' ? undefined : Number(parsed.port)
  } catch {
    return undefined
  }
}

function failedStatus(reason: string): AgentWindowStatus {
  return { status: 'failed', reason }
}

export function createAgentWindowController(deps: AgentWindowControllerDeps): AgentWindowController {
  let window: AgentWindowLike | null = null
  let opening: Promise<AgentWindowStatus> | null = null
  let disposing = false
  let lastError: string | null = null
  let allowedPort: number | null = null
  let placementTimer: ReturnType<typeof setTimeout> | null = null
  let placementWindow: AgentWindowLike | null = null

  const clearPlacementTimer = (): void => {
    if (placementTimer !== null) {
      clearTimeout(placementTimer)
      placementTimer = null
    }
  }

  const samplePlacement = (win: AgentWindowLike): WindowPlacement | null => {
    try {
      const maximized = win.isMaximized?.() === true
      const current = win.getBounds?.()
      const bounds = (maximized ? win.getNormalBounds?.() : undefined) ?? current
      if (bounds === undefined) return null
      if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return null
      if (bounds.width <= 0 || bounds.height <= 0) return null
      // 屏 id 取窗口此刻真实所在的位置（current），不是 getNormalBounds 可能落在旧屏的坐标。
      const displayId = deps.displayIdFor?.(current ?? bounds)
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
    const win = placementWindow
    placementWindow = null
    if (win === null || win.isDestroyed() || deps.savePlacement === undefined) return
    const placement = samplePlacement(win)
    if (placement === null) return
    try {
      deps.savePlacement(placement)
    } catch {
      /* 记位置失败不影响窗口本身 */
    }
  }

  const schedulePlacementSave = (win: AgentWindowLike): void => {
    if (deps.savePlacement === undefined) return
    placementWindow = win
    clearPlacementTimer()
    placementTimer = setTimeout(flushPlacement, AGENT_WINDOW_SAVE_DEBOUNCE_MS)
  }

  const resolvePlacement = async (): Promise<{
    bounds?: AgentWindowBounds
    maximized: boolean
    minWidth: number
    minHeight: number
  }> => {
    let saved: WindowPlacement | null = null
    try {
      saved = (await deps.loadPlacement?.()) ?? null
    } catch {
      saved = null
    }
    const areas = deps.workAreas?.()
    if (areas !== undefined) {
      const resolved = resolveAgentWindowPlacement(saved, areas.workAreas, areas.primary)
      return {
        bounds: resolved.bounds,
        maximized: resolved.maximized,
        minWidth: resolved.minWidth,
        minHeight: resolved.minHeight
      }
    }
    if (saved === null) {
      return { maximized: false, minWidth: AGENT_WINDOW_MIN_WIDTH, minHeight: AGENT_WINDOW_MIN_HEIGHT }
    }
    return {
      bounds: { x: saved.x, y: saved.y, width: saved.width, height: saved.height },
      maximized: saved.maximized,
      minWidth: AGENT_WINDOW_MIN_WIDTH,
      minHeight: AGENT_WINDOW_MIN_HEIGHT
    }
  }

  const isAllowedUrl = (url: string): boolean => {
    if (allowedPort === null) return false
    try {
      const parsed = new URL(url)
      return parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && Number(parsed.port) === allowedPort
    } catch {
      return false
    }
  }

  const recordFailure = (reason: string): AgentWindowStatus => {
    lastError = reason
    return failedStatus(reason)
  }

  const disposeWindow = (): void => {
    const current = window
    window = null
    if (current !== null && !current.isDestroyed()) {
      // 注：写盘是 fire-and-forget；关窗后立刻退出应用可能丢失最后一次位置（已知限制，不阻塞退出）。
      if (placementWindow === current) flushPlacement()
      current.destroy()
    }
  }

  const loadInto = async (win: AgentWindowLike, state: AgentWindowProcessState): Promise<AgentWindowStatus> => {
    const url = state.url
    if (url === undefined) return recordFailure('dsh-url-unavailable')
    const removed = (await deps.clearLoopbackCookies?.(win.webContents).catch(() => 0)) ?? 0
    if (removed > 0) deps.log?.('cleared-loopback-cookies', { count: removed })
    await win.webContents.loadURL(url)
    deps.log?.('dsh.load', { url: sanitizeForLog(url) })
    return { status: 'open' }
  }

  const openWithState = async (
    state: AgentWindowProcessState,
    allowRestartOnce: boolean
  ): Promise<AgentWindowStatus> => {
    allowedPort = portOf(state) ?? null
    const placement = await resolvePlacement()
    const title = await deps.getTitle()
    const win = deps.createWindow({
      title,
      partition: deps.getPartition(),
      isAllowedUrl,
      minWidth: placement.minWidth,
      minHeight: placement.minHeight,
      ...(placement.bounds === undefined ? {} : { bounds: placement.bounds })
    })
    window = win
    win.on('closed', () => {
      if (window === win) window = null
      if (placementWindow === win) {
        clearPlacementTimer()
        placementWindow = null
      }
    })
    win.on('move', () => schedulePlacementSave(win))
    win.on('moved', () => schedulePlacementSave(win))
    win.on('resize', () => schedulePlacementSave(win))
    win.on('resized', () => schedulePlacementSave(win))
    win.on('close', () => {
      // 即使没收到过 move/resize（例如只最大化后直接关窗），关窗前也按当前实际位置写回一次。
      placementWindow = win
      flushPlacement()
    })
    win.once('ready-to-show', () => {
      if (window !== win || win.isDestroyed()) return
      if (placement.maximized) win.maximize?.()
      win.show()
      win.focus()
    })
    deps.decorate?.(win.webContents)
    try {
      const result = await loadInto(win, state)
      if (result.status === 'open') lastError = null
      return result
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      deps.log?.('dsh.load-failed', { stage: 'load', reason: detail })
      disposeWindow()
      if (!allowRestartOnce) return recordFailure('load-failed')
      const restarted = await deps.restartProcess().catch(() => ({ status: 'failed' as const, reason: 'restart-failed' }))
      if (restarted.status !== 'ready') return recordFailure(restarted.reason ?? 'dsh-unavailable')
      return await openWithState(restarted, false)
    }
  }

  const openInternal = async (): Promise<AgentWindowStatus> => {
    if (disposing) return failedStatus('app-quitting')
    const modelReady = deps.getModelReady === undefined ? true : await deps.getModelReady().catch(() => false)
    if (!modelReady) return recordFailure('model-credential-missing')
    let state = deps.getProcessState()
    if (state.status !== 'ready') state = await deps.startProcess()
    if (state.status === 'starting') state = await deps.startProcess()
    if (state.status === 'failed') return recordFailure(state.reason ?? 'dsh-unavailable')
    if (state.status !== 'ready') return recordFailure('dsh-unavailable')
    return await openWithState(state, true)
  }

  const focus = (): boolean => {
    const current = window
    if (current === null || current.isDestroyed()) return false
    if (current.isMinimized?.() === true) current.restore?.()
    current.show()
    current.focus()
    return true
  }

  return {
    async open() {
      if (disposing) return failedStatus('app-quitting')
      if (focus()) return { status: 'open' }
      if (opening !== null) return await opening
      opening = openInternal().finally(() => { opening = null })
      return await opening
    },
    status() {
      if (opening !== null) return { status: 'starting' }
      if (window !== null && !window.isDestroyed()) return { status: 'open' }
      if (lastError !== null) return failedStatus(lastError)
      const processState = deps.getProcessState()
      if (processState.status === 'starting') return { status: 'starting' }
      if (processState.status === 'failed') return failedStatus(processState.reason ?? 'dsh-unavailable')
      return { status: 'idle' }
    },
    async retry() {
      if (disposing) return failedStatus('app-quitting')
      disposeWindow()
      lastError = null
      let state = await deps.restartProcess().catch(() => ({ status: 'failed' as const, reason: 'restart-failed' }))
      if (state.status === 'starting') state = await deps.startProcess()
      if (state.status !== 'ready') return recordFailure(state.reason ?? 'dsh-unavailable')
      return await openWithState(state, false)
    },
    focus,
    dispose() {
      disposing = true
      disposeWindow()
    }
  }
}

function sanitizeForLog(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '(unparsable-url)'
  }
}
