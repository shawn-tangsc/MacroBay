import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  windows: [] as Array<{
    options: Record<string, unknown>
    webContents: {
      openHandler: ((details: { url: string }) => { action: 'deny' }) | null
      listeners: Map<string, Array<(event: unknown) => void>>
    }
    destroyed: boolean
    destroyCalls: number
  }>,
  throwOnWindowOpenHandler: { value: false }
}))

vi.mock('electron', () => {
  class FakeBrowserWindow {
    options: Record<string, unknown>
    webContents: {
      openHandler: ((details: { url: string }) => { action: 'deny' }) | null
      listeners: Map<string, Array<(event: unknown) => void>>
    }
    destroyed = false
    destroyCalls = 0

    constructor(options: Record<string, unknown>) {
      this.options = options
      const owner = this
      this.webContents = {
        openHandler: null,
        listeners: new Map(),
        on(event: string, listener: (event: unknown) => void) {
          owner.webContents.listeners.set(event, [...(owner.webContents.listeners.get(event) ?? []), listener])
        },
        setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }) {
          if (mocks.throwOnWindowOpenHandler.value) throw new Error('window-open-handler-failed')
          owner.webContents.openHandler = handler
        }
      } as never
      mocks.windows.push(owner as never)
    }

    isDestroyed(): boolean { return this.destroyed }
    destroy(): void { this.destroyed = true; this.destroyCalls += 1 }
  }

  return {
    BrowserWindow: FakeBrowserWindow,
    app: { isPackaged: false, getPath: () => '/tmp' },
    nativeTheme: { shouldUseDarkColors: true },
    shell: { openExternal: () => undefined },
    session: {}
  }
})

const { createHiddenWindow } = await import('./hiddenWindow')

type FakeHandle = {
  options: Record<string, unknown>
  webContents: {
    openHandler: ((details: { url: string }) => { action: 'deny' }) | null
    listeners: Map<string, Array<(event: unknown) => void>>
  }
}

function asHandle(window: unknown): FakeHandle {
  return window as FakeHandle
}

describe('hidden window factory', () => {
  it('creates a hidden, non-throttled window on the requested memory partition with the shared security baseline', () => {
    const window = asHandle(createHiddenWindow({
      partition: 'headless-fetch',
      width: 1280,
      height: 900,
      backgroundColor: '#ffffff',
      preload: '/app/preload.js'
    }))

    const options = window.options
    expect(options.show).toBe(false)
    expect(options.width).toBe(1280)
    expect(options.height).toBe(900)
    expect(options.backgroundColor).toBe('#ffffff')
    const webPreferences = options.webPreferences as Record<string, unknown>
    expect(webPreferences.partition).toBe('headless-fetch')
    expect(webPreferences.preload).toBe('/app/preload.js')
    expect(webPreferences.backgroundThrottling).toBe(false)
    expect(webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true
    })
    // 新窗口与页面导航一律拒：隐藏窗口只读一个固定地址。
    expect(window.webContents.openHandler?.({ url: 'https://elsewhere.test' })).toEqual({ action: 'deny' })
    expect([...window.webContents.listeners.keys()]).toContain('will-navigate')
  })

  it('leaves the default session and size alone when no partition or size is requested', () => {
    const window = asHandle(createHiddenWindow())

    expect(window.options.show).toBe(false)
    expect(window.options.width).toBeUndefined()
    expect(window.options.height).toBeUndefined()
    expect(window.options.backgroundColor).toBeUndefined()
    const webPreferences = window.options.webPreferences as Record<string, unknown>
    expect(webPreferences.partition).toBeUndefined()
    expect(webPreferences.preload).toBeUndefined()
  })

  it('destroys the window and rethrows when wiring fails after construction', () => {
    mocks.throwOnWindowOpenHandler.value = true
    try {
      expect(() => createHiddenWindow({ partition: 'headless-fetch' })).toThrow('window-open-handler-failed')
    } finally {
      mocks.throwOnWindowOpenHandler.value = false
    }

    const last = mocks.windows[mocks.windows.length - 1]
    expect(last?.destroyCalls).toBe(1)
    expect(last?.destroyed).toBe(true)
  })
})
