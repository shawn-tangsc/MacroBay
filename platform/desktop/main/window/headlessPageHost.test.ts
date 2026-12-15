import { describe, expect, it, vi } from 'vitest'

import { createDefaultAppSettings } from '../../../settings/schema/appSettings'
import { applySessionProxySettings } from '../../../network/applySessionProxySettings'
import {
  createHeadlessPageReader,
  createHiddenPageWindow,
  type HeadlessPageReaderDeps
} from './headlessPageHost'
import type { HeadlessPageWindow } from './headlessPageReader'

const mocks = vi.hoisted(() => {
  function makeSession() {
    let applied: { mode?: string; proxyRules?: string; proxyBypassRules?: string } | null = null
    return {
      setProxy: vi.fn(async (next: { mode?: string; proxyRules?: string; proxyBypassRules?: string }) => {
        applied = next
      }),
      forceReloadProxyConfig: vi.fn(async () => undefined),
      closeAllConnections: vi.fn(async () => undefined),
      getProxy: vi.fn(async () => ({
        mode: applied?.mode ?? 'direct',
        proxyRules: applied?.proxyRules ?? '',
        proxyBypassRules: applied?.proxyBypassRules ?? ''
      })),
      applied: () => applied
    }
  }

  const hiddenWindows: Array<{
    options: Record<string, unknown>
    webContents: {
      executeJavaScript: ReturnType<typeof vi.fn>
      on: (event: string, listener: (...args: never[]) => void) => void
      removeListener: (event: string, listener: (...args: never[]) => void) => void
    }
    emit: (event: string, ...args: unknown[]) => void
    destroyed: boolean
    destroy: () => void
    isDestroyed: () => boolean
    loadURL: ReturnType<typeof vi.fn>
  }> = []

  return { defaultSession: makeSession(), makeSession, hiddenWindows }
})

vi.mock('electron', () => ({
  session: { defaultSession: mocks.defaultSession }
}))

vi.mock('./hiddenWindow', () => ({
  createHiddenWindow: (options: Record<string, unknown>) => {
    const listeners = new Map<string, Array<(...args: never[]) => void>>()
    const window = {
      options,
      webContents: {
        executeJavaScript: vi.fn(async () => 'true'),
        on: (event: string, listener: (...args: never[]) => void) => {
          listeners.set(event, [...(listeners.get(event) ?? []), listener])
        },
        removeListener: (event: string, listener: (...args: never[]) => void) => {
          listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener))
        }
      },
      emit: (event: string, ...args: unknown[]) => {
        for (const listener of [...(listeners.get(event) ?? [])]) (listener as (...inner: unknown[]) => void)(...args)
      },
      destroyed: false,
      destroy() { window.destroyed = true },
      isDestroyed: () => window.destroyed,
      loadURL: vi.fn(async () => undefined)
    }
    mocks.hiddenWindows.push(window)
    return window
  }
}))

const CUSTOM_NETWORK = {
  ...createDefaultAppSettings().network,
  proxyMode: 'custom' as const,
  proxyUrl: 'http://127.0.0.1:7888'
}

function okWindow(): HeadlessPageWindow {
  return {
    loadURL: async () => undefined,
    executeJavaScript: async <T>(code: string) => (code.includes('outerHTML') ? '<html></html>' : true) as T,
    onDidFailLoad: () => () => undefined,
    onRenderProcessGone: () => () => undefined,
    destroy: () => undefined
  }
}

function readerWith(deps: Partial<HeadlessPageReaderDeps> & Pick<HeadlessPageReaderDeps, 'readNetwork'>) {
  return createHeadlessPageReader({ createWindow: () => okWindow(), ...deps })
}

const input = {
  url: 'https://example.test/page',
  waitFor: { script: 'true', timeoutMs: 100 }
} as const

describe('headless page host', () => {
  it('applies the same custom proxy rules to the memory partition as the default session', async () => {
    await applySessionProxySettings(CUSTOM_NETWORK)
    const partitionSession = mocks.makeSession()
    const reader = readerWith({
      readNetwork: async () => CUSTOM_NETWORK,
      fromPartition: () => partitionSession
    })

    const outcome = await reader(input)

    expect(outcome.state).toBe('ok')
    // 判据先行：custom 模式下，本分区 `getProxy({})` 的结果必须与默认会话相等。
    expect(await partitionSession.getProxy()).toEqual(await mocks.defaultSession.getProxy())
    expect(await partitionSession.getProxy()).toMatchObject({
      proxyRules: 'http=127.0.0.1:7888;https=127.0.0.1:7888'
    })
    expect(partitionSession.setProxy).toHaveBeenCalledWith(expect.objectContaining({ mode: 'fixed_servers' }))
    expect(partitionSession.forceReloadProxyConfig).toHaveBeenCalledTimes(1)
  })

  it('reports proxy-required without opening a window when the proxy resolves to direct', async () => {
    const partitionSession = mocks.makeSession()
    const created: string[] = []
    const reader = createHeadlessPageReader({
      readNetwork: async () => ({ ...createDefaultAppSettings().network, proxyMode: 'none' }),
      fromPartition: () => partitionSession,
      createWindow: (partition) => { created.push(partition); return okWindow() }
    })

    const outcome = await reader(input)

    expect(outcome).toEqual({ state: 'failed', reason: 'proxy-required' })
    expect(created).toEqual([])
    expect(partitionSession.setProxy).not.toHaveBeenCalled()
  })

  it('reports proxy-unavailable without opening a window when the partition proxy cannot be applied', async () => {
    const partitionSession = mocks.makeSession()
    partitionSession.forceReloadProxyConfig.mockRejectedValueOnce(new Error('reload-failed'))
    const created: string[] = []
    const reader = createHeadlessPageReader({
      readNetwork: async () => CUSTOM_NETWORK,
      fromPartition: () => partitionSession,
      createWindow: (partition) => { created.push(partition); return okWindow() }
    })

    const outcome = await reader(input)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'proxy-unavailable', detail: 'reload-failed' })
    expect(created).toEqual([])
  })

  it('builds the hidden window in the caller-visible partition and forwards load failures with their frame flag', () => {
    const port = createHiddenPageWindow('headless-fetch')

    expect(mocks.hiddenWindows[0]?.options.partition).toBe('headless-fetch')
    const failures: Array<{ errorCode: number; isMainFrame: boolean }> = []
    port.onDidFailLoad((failure) => failures.push({ errorCode: failure.errorCode, isMainFrame: failure.isMainFrame }))
    const window = mocks.hiddenWindows[0]!
    // 宿主只做事件翻译：帧标志一并交回，由 `readHeadlessPage` 统一决定「主帧才算数」。
    window.emit('did-fail-load', {}, -130, 'ERR_PROXY_CONNECTION_FAILED', 'https://example.test', false)
    window.emit('did-fail-load', {}, -130, 'ERR_PROXY_CONNECTION_FAILED', 'https://example.test', true)
    expect(failures).toEqual([
      { errorCode: -130, isMainFrame: false },
      { errorCode: -130, isMainFrame: true }
    ])
    expect(window.destroyed).toBe(false)
    port.destroy()
    expect(window.destroyed).toBe(true)
  })
})
