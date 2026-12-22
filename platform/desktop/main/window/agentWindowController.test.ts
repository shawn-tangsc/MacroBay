import { describe, expect, it, vi } from 'vitest'

import { createAgentWindowController, type AgentWindowContentsLike, type AgentWindowLike, type AgentWindowProcessState } from './agentWindowController'
import type { WindowPlacement } from '../../../settings/schema/appSettings'
import type { AgentWindowWorkArea } from './agentWindowState'

type FakeWindow = AgentWindowLike & {
  focusCalls: number
  showCalls: number
  destroyCalls: number
  maximizeCalls: number
  closed: boolean
  bounds: { x: number; y: number; width: number; height: number }
  maximized: boolean
  emit: (event: string) => void
  emitOnce: (event: string) => void
  emitContents: (event: string, ...args: unknown[]) => void
}

function fakeWindow(loadURL: (url: string) => Promise<void>): FakeWindow {
  const listeners = new Map<string, Array<(...args: never[]) => void>>()
  const onceListeners = new Map<string, Array<(...args: never[]) => void>>()
  const contentsListeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const win: FakeWindow = {
    focusCalls: 0,
    showCalls: 0,
    destroyCalls: 0,
    maximizeCalls: 0,
    closed: false,
    bounds: { x: 100, y: 100, width: 1180, height: 812 },
    maximized: false,
    webContents: {
      loadURL,
      on: (event: string, listener: (...args: never[]) => void) => {
        contentsListeners.set(event, [...(contentsListeners.get(event) ?? []), listener as unknown as (...args: unknown[]) => void])
        return undefined
      },
      removeListener: (event: string, listener: (...args: never[]) => void) => {
        contentsListeners.set(event, (contentsListeners.get(event) ?? []).filter((item) => item !== (listener as unknown as (...args: unknown[]) => void)))
        return undefined
      }
    } as unknown as AgentWindowContentsLike,
    show: () => { win.showCalls += 1 },
    focus: () => { win.focusCalls += 1 },
    restore: () => undefined,
    isMinimized: () => false,
    getBounds: () => win.bounds,
    getNormalBounds: () => win.bounds,
    isMaximized: () => win.maximized,
    maximize: () => { win.maximizeCalls += 1; win.maximized = true },
    destroy: () => { win.destroyCalls += 1; win.closed = true },
    isDestroyed: () => win.closed,
    once: (event, listener) => {
      onceListeners.set(event, [...(onceListeners.get(event) ?? []), listener])
      return win
    },
    on: (event, listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
      return win
    },
    emit: (event) => {
      for (const listener of listeners.get(event) ?? []) listener()
    },
    emitOnce: (event) => {
      for (const listener of onceListeners.get(event) ?? []) listener()
    },
    emitContents: (event, ...args) => {
      for (const listener of contentsListeners.get(event) ?? []) listener(...args)
    }
  }
  return win
}

function setup(overrides: {
  state?: AgentWindowProcessState
  start?: () => Promise<AgentWindowProcessState>
  restart?: () => Promise<AgentWindowProcessState>
  load?: (url: string) => Promise<void>
  modelReady?: boolean
  loadPlacement?: WindowPlacement | null
  savePlacement?: (placement: WindowPlacement) => void
  workAreas?: { workAreas: readonly AgentWindowWorkArea[]; primary: AgentWindowWorkArea }
  displayIdFor?: (bounds: { x: number; y: number; width: number; height: number }) => number | undefined
  loadTimeoutMs?: number
  stepTimeoutMs?: number
  processTimeoutMs?: number
  getTitle?: () => string | Promise<string>
  clearLoopbackCookies?: (contents: AgentWindowContentsLike) => Promise<number>
} = {}) {
  const windows: FakeWindow[] = []
  const createdInputs: Array<Parameters<Parameters<typeof createAgentWindowController>[0]['createWindow']>[0]> = []
  const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
  const loadURL = overrides.load ?? (async () => undefined)
  let state: AgentWindowProcessState = overrides.state ?? { status: 'ready', url: 'http://127.0.0.1:5000/?token=t', port: 5000 }
  const startProcess = vi.fn(async () => overrides.start ? await overrides.start() : state)
  const restartProcess = vi.fn(async () => overrides.restart ? await overrides.restart() : state)
  const controller = createAgentWindowController({
    createWindow: (input) => {
      createdInputs.push(input)
      const win = fakeWindow(loadURL)
      windows.push(win)
      return win
    },
    getTitle: overrides.getTitle ?? (() => '小道童一卦'),
    getPartition: () => 'agent-dsh',
    getProcessState: () => state,
    startProcess,
    restartProcess,
    getModelReady: async () => overrides.modelReady ?? true,
    ...('loadPlacement' in overrides ? { loadPlacement: async () => overrides.loadPlacement ?? null } : {}),
    ...(overrides.savePlacement === undefined ? {} : { savePlacement: overrides.savePlacement }),
    ...(overrides.workAreas === undefined ? {} : { workAreas: () => overrides.workAreas! }),
    ...(overrides.displayIdFor === undefined ? {} : { displayIdFor: overrides.displayIdFor }),
    ...(overrides.loadTimeoutMs === undefined ? {} : { loadTimeoutMs: overrides.loadTimeoutMs }),
    ...(overrides.stepTimeoutMs === undefined ? {} : { stepTimeoutMs: overrides.stepTimeoutMs }),
    ...(overrides.processTimeoutMs === undefined ? {} : { processTimeoutMs: overrides.processTimeoutMs }),
    ...(overrides.clearLoopbackCookies === undefined ? {} : { clearLoopbackCookies: overrides.clearLoopbackCookies }),
    log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
  })
  return { controller, windows, createdInputs, startProcess, restartProcess, logs, setState: (next: AgentWindowProcessState) => { state = next } }
}

describe('agentWindowController 单实例与生命周期', () => {
  it('连续 open 五次只建一个窗口；已开再 open 只 focus', async () => {
    const f = setup()
    const results = await Promise.all([f.controller.open(), f.controller.open(), f.controller.open(), f.controller.open(), f.controller.open()])
    expect(results.every((r) => r.status === 'open')).toBe(true)
    expect(f.windows).toHaveLength(1)
    await f.controller.open()
    expect(f.windows).toHaveLength(1)
    expect(f.windows[0]!.focusCalls).toBeGreaterThanOrEqual(1)
    expect(f.controller.status().status).toBe('open')
  })

  it('只放行当前端口的回环同源导航', async () => {
    const f = setup()
    await f.controller.open()
    const allow = f.createdInputs[0]!.isAllowedUrl
    expect(allow('http://127.0.0.1:5000/team')).toBe(true)
    expect(allow('http://127.0.0.1:5001/team')).toBe(false)
    expect(allow('http://localhost:5000/team')).toBe(false)
    expect(allow('https://example.com/')).toBe(false)
  })

  it('关窗只销毁 webContents；再 open 才新建，不调用 restart', async () => {
    const f = setup()
    await f.controller.open()
    const first = f.windows[0]!
    first.emit('closed')
    expect(f.controller.status().status).toBe('idle')
    expect(f.restartProcess).not.toHaveBeenCalled()
    await f.controller.open()
    expect(f.windows).toHaveLength(2)
    expect(f.restartProcess).not.toHaveBeenCalled()
  })

  it('模型凭据未就绪 → 不建窗、返回具名失败', async () => {
    const f = setup({ modelReady: false })
    await expect(f.controller.open()).resolves.toMatchObject({ status: 'failed', reason: 'model-credential-missing' })
    expect(f.windows).toHaveLength(0)
  })

  it('首次 load 失败 → restart 一次后重试；仍失败才报 failed', async () => {
    const f = setup({ load: async () => { throw new Error('net down') } })
    f.restartProcess.mockResolvedValue({ status: 'ready', url: 'http://127.0.0.1:5000/?token=t', port: 5000 })
    await expect(f.controller.open()).resolves.toMatchObject({ status: 'failed', reason: 'load-failed' })
    expect(f.restartProcess).toHaveBeenCalledTimes(1)
    expect(f.controller.status()).toMatchObject({ status: 'failed', reason: 'load-failed' })
    expect(f.logs).toContainEqual(expect.objectContaining({
      event: 'load-failed',
      fields: expect.objectContaining({ stage: 'load-url', url: 'http://127.0.0.1:5000/' })
    }))
  })

  it('loadURL 永不 resolve → 超时落 failed/load-timeout，opening 释放', async () => {
    vi.useFakeTimers()
    try {
      const f = setup({ load: () => new Promise<void>(() => undefined), loadTimeoutMs: 25 })
      const pending = f.controller.open()
      await vi.advanceTimersByTimeAsync(25)
      await vi.advanceTimersByTimeAsync(25)
      await expect(pending).resolves.toMatchObject({ status: 'failed', reason: 'load-timeout' })
      expect(f.controller.status()).toMatchObject({ status: 'failed', reason: 'load-timeout' })
      expect(f.logs).toContainEqual(expect.objectContaining({
        event: 'load-failed',
        fields: expect.objectContaining({ stage: 'timeout', url: 'http://127.0.0.1:5000/' })
      }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('did-fail-load → failed/load-failed；日志带 stage、脱敏 url 与原因', async () => {
    let f!: ReturnType<typeof setup>
    f = setup({
      load: async () => {
        const win = f.windows.at(-1)!
        win.emitContents('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:5000/?token=t', true)
        return await new Promise<void>(() => undefined)
      }
    })
    await expect(f.controller.open()).resolves.toMatchObject({ status: 'failed', reason: 'load-failed' })
    expect(f.controller.status()).toMatchObject({ status: 'failed', reason: 'load-failed' })
    expect(f.logs).toContainEqual(expect.objectContaining({
      event: 'load-failed',
      fields: expect.objectContaining({
        stage: 'did-fail-load',
        url: 'http://127.0.0.1:5000/',
        reason: expect.stringContaining('ERR_CONNECTION_REFUSED')
      })
    }))
  })

  it('render-process-gone → failed/render-process-gone，opening 释放', async () => {
    let f!: ReturnType<typeof setup>
    f = setup({
      load: async () => {
        f.windows.at(-1)!.emitContents('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
        return await new Promise<void>(() => undefined)
      }
    })
    await expect(f.controller.open()).resolves.toMatchObject({ status: 'failed', reason: 'render-process-gone' })
    expect(f.controller.status()).toMatchObject({ status: 'failed', reason: 'render-process-gone' })
    expect(f.logs).toContainEqual(expect.objectContaining({
      event: 'load-failed',
      fields: expect.objectContaining({ stage: 'render-process-gone', reason: expect.stringContaining('crashed') })
    }))
  })

  it('getTitle 抛错不挂住 opening：降级标题并正常开窗', async () => {
    const f = setup({ getTitle: async () => { throw new Error('settings read failed') } })
    await expect(f.controller.open()).resolves.toMatchObject({ status: 'open' })
    expect(f.createdInputs[0]!.title).toBe('')
    expect(f.logs).toContainEqual(expect.objectContaining({
      event: 'load-degraded',
      fields: expect.objectContaining({ stage: 'title' })
    }))
  })

  it('clearLoopbackCookies 挂住按短步骤超时降级，load 照常完成', async () => {
    vi.useFakeTimers()
    try {
      const f = setup({
        stepTimeoutMs: 20,
        clearLoopbackCookies: () => new Promise<number>(() => undefined)
      })
      const pending = f.controller.open()
      await vi.advanceTimersByTimeAsync(20)
      await expect(pending).resolves.toMatchObject({ status: 'open' })
      expect(f.logs).toContainEqual(expect.objectContaining({
        event: 'load-degraded',
        fields: expect.objectContaining({ stage: 'clear-cookies' })
      }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('retry 会重启进程再开窗；dispose 后拒绝再开', async () => {
    const f = setup()
    await f.controller.open()
    f.windows[0]!.emit('closed')
    await expect(f.controller.retry()).resolves.toMatchObject({ status: 'open' })
    expect(f.restartProcess).toHaveBeenCalledTimes(1)
    f.controller.dispose()
    await expect(f.controller.open()).resolves.toMatchObject({ status: 'failed', reason: 'app-quitting' })
  })
})

describe('agentWindowController 位置尺寸记忆', () => {
  it('恢复上次位置：越界坐标夹回工作区，最大化在就绪后还原', async () => {
    const primary = { x: 0, y: 0, width: 1440, height: 900 }
    const f = setup({
      loadPlacement: { x: 1200, y: 500, width: 1000, height: 700, maximized: true },
      workAreas: { workAreas: [primary], primary }
    })
    await f.controller.open()
    expect(f.createdInputs[0]!.bounds).toEqual({ x: 440, y: 200, width: 1000, height: 700 })
    expect(f.createdInputs[0]!.minWidth).toBe(900)
    expect(f.createdInputs[0]!.minHeight).toBe(600)
    f.windows[0]!.emitOnce('ready-to-show')
    expect(f.windows[0]!.maximizeCalls).toBe(1)
    expect(f.windows[0]!.showCalls).toBe(1)
  })

  it('小屏工作区：工厂最小尺寸与夹取结论用同一份（700×500 工作区不受 900 最小宽卡住）', async () => {
    const tiny = { x: 0, y: 0, width: 700, height: 500 }
    const f = setup({ workAreas: { workAreas: [tiny], primary: tiny } })
    await f.controller.open()
    expect(f.createdInputs[0]!.bounds).toEqual({ x: 0, y: 0, width: 700, height: 500 })
    expect(f.createdInputs[0]!.minWidth).toBe(700)
    expect(f.createdInputs[0]!.minHeight).toBe(500)
  })

  it('保存时带窗口实际所在屏 id；恢复时优先按屏 id 选屏（最大化旧坐标在别的屏也能回到原屏）', async () => {
    const primaryArea = { id: 1, x: 0, y: 0, width: 1728, height: 1024 }
    const leftPortrait = { id: 2, x: -1080, y: -1080, width: 1080, height: 1920 }
    const savePlacement = vi.fn()
    const f = setup({
      savePlacement,
      loadPlacement: { x: 200, y: 38, width: 1080, height: 1024, maximized: true, displayId: 2 },
      workAreas: { workAreas: [primaryArea, leftPortrait], primary: primaryArea },
      displayIdFor: () => 2
    })
    await f.controller.open()
    expect(f.createdInputs[0]!.bounds).toEqual({ x: -1080, y: -184, width: 1080, height: 1024 })

    const win = f.windows[0]!
    win.bounds = { x: -1080, y: -1055, width: 1080, height: 1895 }
    win.maximized = true
    win.emit('close')
    expect(savePlacement).toHaveBeenCalledWith(expect.objectContaining({ maximized: true, displayId: 2 }))
  })

  it('move/resize 去抖 500ms 写回；关窗前没落盘的立即写回（最大化时用普通尺寸）', async () => {
    vi.useFakeTimers()
    try {
      const savePlacement = vi.fn()
      const f = setup({ savePlacement })
      await f.controller.open()
      const win = f.windows[0]!
      win.bounds = { x: 10, y: 20, width: 1000, height: 700 }
      win.emit('resize')
      win.bounds = { x: 30, y: 40, width: 1100, height: 720 }
      win.emit('move')
      expect(savePlacement).not.toHaveBeenCalled()
      vi.advanceTimersByTime(499)
      expect(savePlacement).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(savePlacement).toHaveBeenCalledTimes(1)
      expect(savePlacement).toHaveBeenCalledWith({ x: 30, y: 40, width: 1100, height: 720, maximized: false })

      win.bounds = { x: 50, y: 60, width: 1000, height: 700 }
      win.maximized = true
      win.emit('resize')
      win.emit('close')
      expect(savePlacement).toHaveBeenLastCalledWith({ x: 50, y: 60, width: 1000, height: 700, maximized: true })
    } finally {
      vi.useRealTimers()
    }
  })
})
