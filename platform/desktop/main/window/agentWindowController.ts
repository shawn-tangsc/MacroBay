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
import {
  AgentWindowOpenError,
  openFailureOf,
  reasonOf,
  runAgentWindowLoad,
  sanitizeAgentWindowFailureReason,
  sanitizeAgentWindowUrl,
  withTimeout,
  type AgentWindowLoadContents
} from './agentWindowLoad'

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

export type AgentWindowContentsLike = AgentWindowLoadContents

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
  /** loadURL 超时（毫秒）；缺省 20s。测试/装配可覆盖。 */
  loadTimeoutMs?: number
  /** 位置/语言/清 cookie 等短步骤超时；超时按缺省降级，不让 open 挂住。 */
  stepTimeoutMs?: number
  /** 起/重启 DSH 进程的超时；缺省 60s。 */
  processTimeoutMs?: number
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

const DEFAULT_LOAD_TIMEOUT_MS = 20_000
const DEFAULT_STEP_TIMEOUT_MS = 10_000
const DEFAULT_PROCESS_TIMEOUT_MS = 60_000

export function createAgentWindowController(deps: AgentWindowControllerDeps): AgentWindowController {
  let window: AgentWindowLike | null = null
  let opening: Promise<AgentWindowStatus> | null = null
  let disposing = false
  let lastError: string | null = null
  let allowedPort: number | null = null
  let placementTimer: ReturnType<typeof setTimeout> | null = null
  let placementWindow: AgentWindowLike | null = null
  const loadTimeoutMs = deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS
  const stepTimeoutMs = deps.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS
  const processTimeoutMs = deps.processTimeoutMs ?? DEFAULT_PROCESS_TIMEOUT_MS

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
      const pending = deps.loadPlacement === undefined
        ? Promise.resolve(null)
        : Promise.resolve().then(() => deps.loadPlacement!())
      saved = (await withTimeout(pending, stepTimeoutMs, () =>
        new AgentWindowOpenError('placement', 'window-placement-timeout', 'loadPlacement timed out')
      )) ?? null
    } catch (error) {
      deps.log?.('load-degraded', { stage: 'placement', reason: reasonOf(error) })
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

  const logFailure = (failure: AgentWindowOpenError, url: string | undefined): void => {
    deps.log?.('load-failed', {
      stage: failure.stage,
      url: url === undefined ? '(none)' : sanitizeAgentWindowUrl(url),
      reason: sanitizeAgentWindowFailureReason(failure.message)
    })
  }

  const logDegraded = (stage: string, error: unknown): void => {
    deps.log?.('load-degraded', { stage, reason: sanitizeAgentWindowFailureReason(reasonOf(error)) })
  }

  const timedProcessCall = (
    call: () => Promise<AgentWindowProcessState>,
    stage: string,
    statusReason: string
  ): Promise<AgentWindowProcessState> => withTimeout(
    Promise.resolve().then(call),
    processTimeoutMs,
    () => new AgentWindowOpenError(stage, statusReason, `${stage} timed out after ${processTimeoutMs}ms`)
  )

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
    if (url === undefined) {
      const failure = new AgentWindowOpenError('url', 'dsh-url-unavailable', 'DSH process has no URL yet')
      logFailure(failure, undefined)
      return recordFailure(failure.statusReason)
    }
    let removed = 0
    if (deps.clearLoopbackCookies !== undefined) {
      try {
        removed = (await withTimeout(
          Promise.resolve().then(() => deps.clearLoopbackCookies!(win.webContents)),
          stepTimeoutMs,
          () => new AgentWindowOpenError('clear-cookies', 'cookie-clear-timeout', 'clearLoopbackCookies timed out')
        )) ?? 0
      } catch (error) {
        logDegraded('clear-cookies', error)
        removed = 0
      }
    }
    if (removed > 0) deps.log?.('cleared-loopback-cookies', { count: removed })
    deps.log?.('load-start', { url: sanitizeAgentWindowUrl(url) })
    await runAgentWindowLoad(win.webContents, url, loadTimeoutMs)
    deps.log?.('load', { url: sanitizeAgentWindowUrl(url) })
    return { status: 'open' }
  }

  const openWithState = async (
    state: AgentWindowProcessState,
    allowRestartOnce: boolean
  ): Promise<AgentWindowStatus> => {
    allowedPort = portOf(state) ?? null
    const placement = await resolvePlacement()
    deps.log?.('open-stage', { stage: 'placement' })
    let title = ''
    try {
      title = await withTimeout(
        Promise.resolve().then(() => deps.getTitle()),
        stepTimeoutMs,
        () => new AgentWindowOpenError('title', 'window-title-timeout', 'getTitle timed out')
      )
    } catch (error) {
      logDegraded('title', error)
    }
    deps.log?.('open-stage', { stage: 'title' })
    let win: AgentWindowLike
    try {
      win = deps.createWindow({
        title,
        partition: deps.getPartition(),
        isAllowedUrl,
        minWidth: placement.minWidth,
        minHeight: placement.minHeight,
        ...(placement.bounds === undefined ? {} : { bounds: placement.bounds })
      })
    } catch (error) {
      const failure = openFailureOf(error, 'create-window')
      logFailure(failure, state.url)
      return recordFailure(failure.statusReason)
    }
    window = win
    deps.log?.('open-stage', { stage: 'window-created' })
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
    try {
      deps.decorate?.(win.webContents)
    } catch (error) {
      const failure = openFailureOf(error, 'decorate')
      logFailure(failure, state.url)
      disposeWindow()
      return recordFailure(failure.statusReason)
    }
    try {
      const result = await loadInto(win, state)
      if (result.status === 'open') lastError = null
      return result
    } catch (error) {
      const failure = openFailureOf(error, 'load')
      logFailure(failure, state.url)
      disposeWindow()
      if (!allowRestartOnce) return recordFailure(failure.statusReason)
      const restarted = await timedProcessCall(
        () => deps.restartProcess(),
        'restart-process',
        'dsh-restart-timeout'
      ).catch((restartError: unknown) => {
        const restartFailure = openFailureOf(restartError, 'restart-process')
        logFailure(restartFailure, state.url)
        return { status: 'failed' as const, reason: restartFailure.statusReason }
      })
      if (restarted.status !== 'ready') return recordFailure(restarted.reason ?? 'dsh-unavailable')
      return await openWithState(restarted, false)
    }
  }

  const openInternal = async (): Promise<AgentWindowStatus> => {
    if (disposing) return failedStatus('app-quitting')
    try {
      deps.log?.('open-begin', {})
      let modelReady = true
      if (deps.getModelReady !== undefined) {
        try {
          modelReady = await withTimeout(
            Promise.resolve().then(() => deps.getModelReady!()),
            stepTimeoutMs,
            () => new AgentWindowOpenError('model-ready', 'model-credential-timeout', 'getModelReady timed out')
          )
        } catch (error) {
          if (error instanceof AgentWindowOpenError) {
            logFailure(error, deps.getProcessState().url)
            return recordFailure(error.statusReason)
          }
          modelReady = false
        }
      }
      if (!modelReady) {
        const failure = new AgentWindowOpenError('model-ready', 'model-credential-missing', 'model credential not ready')
        logFailure(failure, deps.getProcessState().url)
        return recordFailure(failure.statusReason)
      }
      deps.log?.('open-stage', { stage: 'model-ready' })
      let state = deps.getProcessState()
      if (state.status !== 'ready') {
        state = await timedProcessCall(() => deps.startProcess(), 'start-process', 'dsh-start-timeout')
      }
      if (state.status === 'starting') {
        state = await timedProcessCall(() => deps.startProcess(), 'start-process', 'dsh-start-timeout')
      }
      if (state.status === 'failed') return recordFailure(state.reason ?? 'dsh-unavailable')
      if (state.status !== 'ready') return recordFailure('dsh-unavailable')
      deps.log?.('open-stage', { stage: 'process-ready' })
      return await openWithState(state, true)
    } catch (error) {
      const failure = openFailureOf(error, 'open')
      logFailure(failure, deps.getProcessState().url)
      return recordFailure(failure.statusReason)
    }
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
      let state = await timedProcessCall(
        () => deps.restartProcess(),
        'restart-process',
        'dsh-restart-timeout'
      ).catch((error: unknown) => {
        const failure = openFailureOf(error, 'restart-process')
        logFailure(failure, deps.getProcessState().url)
        return { status: 'failed' as const, reason: failure.statusReason }
      })
      if (state.status === 'starting') {
        state = await timedProcessCall(
          () => deps.startProcess(),
          'start-process',
          'dsh-start-timeout'
        ).catch((error: unknown) => {
          const failure = openFailureOf(error, 'start-process')
          logFailure(failure, deps.getProcessState().url)
          return { status: 'failed' as const, reason: failure.statusReason }
        })
      }
      if (state.status !== 'ready') return recordFailure(state.reason ?? 'dsh-unavailable')
      try {
        return await openWithState(state, false)
      } catch (error) {
        const failure = openFailureOf(error, 'open')
        logFailure(failure, state.url)
        return recordFailure(failure.statusReason)
      }
    },
    focus,
    dispose() {
      disposing = true
      disposeWindow()
    }
  }
}
