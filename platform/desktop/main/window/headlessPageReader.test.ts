import { describe, expect, it } from 'vitest'

import {
  readHeadlessPage,
  type HeadlessPagePorts,
  type HeadlessPageReadInput,
  type HeadlessPageWindow,
  type PageLoadFailure,
  type SessionProxyReadiness
} from './headlessPageReader'

const WAIT_SCRIPT = 'document.querySelector("#ready") !== null'
const EXTRACT_SCRIPT = '({ topics: 1 })'
const HTML = '<html><body><div id="ready">ok</div></body></html>'

function fakeClock() {
  let current = 0
  return {
    now: () => current,
    wait: async (ms: number) => { current += ms }
  }
}

type WindowBehavior = {
  ready?: readonly unknown[]
  html?: string
  extractValue?: unknown
  load?: 'resolve' | 'reject' | 'hang'
  /** 载入过程中由页面/网络层抛出的 `did-fail-load`（在 loadURL 里触发，确保订阅已挂上）。 */
  loadFailures?: readonly PageLoadFailure[]
  renderGoneOnLoad?: boolean
  extractThrows?: boolean
}

/** 假窗口：只实现被调用的一面，并把每次调用记下来——守卫靠「有没有真的拆」而不是靠感觉。 */
function fakeWindow(behavior: WindowBehavior = {}) {
  const failListeners: Array<(failure: PageLoadFailure) => void> = []
  const goneListeners: Array<() => void> = []
  const calls = { load: 0, destroyed: 0, execute: [] as string[] }
  let readyIndex = 0

  const emitFailures = () => {
    for (const failure of behavior.loadFailures ?? []) {
      for (const listener of [...failListeners]) listener(failure)
    }
  }

  const window: HeadlessPageWindow = {
    loadURL() {
      calls.load += 1
      emitFailures()
      if (behavior.renderGoneOnLoad === true) for (const listener of [...goneListeners]) listener()
      if (behavior.load === 'hang') return new Promise<void>(() => undefined)
      if (behavior.load === 'reject') return Promise.reject(new Error('load-rejected'))
      return Promise.resolve()
    },
    executeJavaScript<T>(code: string): Promise<T> {
      calls.execute.push(code)
      if (code === 'document.documentElement.outerHTML') return Promise.resolve((behavior.html ?? '') as T)
      if (code === EXTRACT_SCRIPT) {
        if (behavior.extractThrows === true) return Promise.reject(new Error('extract-failed'))
        return Promise.resolve(behavior.extractValue as T)
      }
      const state = behavior.ready?.[Math.min(readyIndex, behavior.ready.length - 1)] ?? true
      readyIndex += 1
      return Promise.resolve(state as T)
    },
    onDidFailLoad(listener) {
      failListeners.push(listener)
      return () => { const index = failListeners.indexOf(listener); if (index >= 0) failListeners.splice(index, 1) }
    },
    onRenderProcessGone(listener) {
      goneListeners.push(listener)
      return () => { const index = goneListeners.indexOf(listener); if (index >= 0) goneListeners.splice(index, 1) }
    },
    destroy() { calls.destroyed += 1 }
  }

  return { window, calls }
}

function readInput(overrides: Partial<HeadlessPageReadInput> = {}): HeadlessPageReadInput {
  return {
    url: 'https://example.test/page',
    waitFor: { script: WAIT_SCRIPT, timeoutMs: 1000 },
    extractScript: EXTRACT_SCRIPT,
    ...overrides
  }
}

function basePorts(options: {
  window?: HeadlessPageWindow
  readiness?: SessionProxyReadiness
  prepareThrows?: boolean
  createThrows?: boolean
  clock?: ReturnType<typeof fakeClock>
} = {}) {
  const created: string[] = []
  const clock = options.clock ?? fakeClock()
  const ports: HeadlessPagePorts = {
    prepareSession: async () => {
      if (options.prepareThrows === true) throw new Error('session-setup-failed')
      return options.readiness ?? { ok: true }
    },
    createWindow: (partition) => {
      created.push(partition)
      if (options.createThrows === true) throw new Error('window-construction-failed')
      return options.window ?? fakeWindow().window
    },
    wait: clock.wait,
    now: clock.now,
    pollMs: 10
  }
  return { ports, created, clock }
}

describe('headless page reader', () => {
  it('waits for the page to declare itself ready, then returns rendered html and value', async () => {
    const fake = fakeWindow({ ready: [false, false, true], html: HTML, extractValue: { topics: 1 } })
    const { ports, created } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toEqual({ state: 'ok', html: HTML, value: { topics: 1 } })
    // 默认分区是平台自己的内存分区，产品不用自己挑。
    expect(created).toEqual(['headless-fetch'])
    expect(fake.calls.load).toBe(1)
    expect(fake.calls.destroyed).toBe(1)
  })

  it('returns null value when the caller asks for no extraction', async () => {
    const fake = fakeWindow({ ready: [true], html: HTML })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput({ extractScript: undefined }), ports)

    expect(outcome).toEqual({ state: 'ok', html: HTML, value: null })
  })

  it('reports proxy-required before opening a window when the effective proxy is direct', async () => {
    const { ports, created } = basePorts({ readiness: { ok: false, reason: 'proxy-required' } })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toEqual({ state: 'failed', reason: 'proxy-required' })
    expect(created).toEqual([])
  })

  it('reports proxy-unavailable when the partition session cannot be prepared', async () => {
    const { ports } = basePorts({ prepareThrows: true })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'proxy-unavailable' })
  })

  it.each([
    ['ERR_PROXY_CONNECTION_FAILED', -130],
    ['ERR_TUNNEL_CONNECTION_FAILED', -111],
    ['ERR_NAME_NOT_RESOLVED', -105]
  ])('maps %s to proxy-unavailable and still tears the window down', async (description, errorCode) => {
    const fake = fakeWindow({
      load: 'reject',
      loadFailures: [{ errorCode, errorDescription: description, isMainFrame: true }]
    })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'proxy-unavailable' })
    expect(outcome.state === 'failed' ? outcome.detail : '').toContain(description)
    expect(fake.calls.destroyed).toBe(1)
  })

  it('does not pretend a non-proxy load failure is a proxy problem', async () => {
    const fake = fakeWindow({
      load: 'reject',
      loadFailures: [{ errorCode: -200, errorDescription: 'ERR_CERT_AUTHORITY_INVALID', isMainFrame: true }]
    })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'render-timeout' })
  })

  it('ignores a subframe did-fail-load and keeps waiting for the main frame', async () => {
    const fake = fakeWindow({
      ready: [false, true],
      html: HTML,
      extractValue: 'ok',
      loadFailures: [{ errorCode: -130, errorDescription: 'ERR_PROXY_CONNECTION_FAILED', isMainFrame: false }]
    })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toEqual({ state: 'ok', html: HTML, value: 'ok' })
  })

  it('reports render-timeout when the page loads but never reaches the wait condition', async () => {
    const fake = fakeWindow({ ready: [false], html: HTML })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput({ waitFor: { script: WAIT_SCRIPT, timeoutMs: 100 } }), ports)

    // 页面已经加载出来，只是等不到节点：内容必须交回，产品才能把挑战页与真超时分开判。
    expect(outcome).toMatchObject({ state: 'failed', reason: 'render-timeout', detail: 'wait-timeout', html: HTML })
    expect(fake.calls.destroyed).toBe(1)
  })

  it('does not hang on a loadURL that never settles', async () => {
    const fake = fakeWindow({ load: 'hang' })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput({ waitFor: { script: WAIT_SCRIPT, timeoutMs: 100 } }), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'render-timeout', detail: 'load-timeout' })
    // 页面根本没载进来，不可能有内容：不给一个空串冒充「读到了」。
    expect('html' in outcome).toBe(false)
    expect(fake.calls.destroyed).toBe(1)
  })

  it('reports window-failed (not render-timeout) when the renderer process is gone', async () => {
    const fake = fakeWindow({ ready: [false], html: HTML, renderGoneOnLoad: true })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput({ waitFor: { script: WAIT_SCRIPT, timeoutMs: 10_000 } }), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'window-failed', detail: 'render-process-gone' })
    expect(fake.calls.destroyed).toBe(1)
  })

  it('reports window-failed when the window cannot be constructed', async () => {
    const { ports } = basePorts({ createThrows: true })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'window-failed' })
  })

  it('reports render-timeout when extraction throws, and still destroys the window', async () => {
    const fake = fakeWindow({ ready: [true], html: HTML, extractThrows: true })
    const { ports } = basePorts({ window: fake.window })

    const outcome = await readHeadlessPage(readInput(), ports)

    expect(outcome).toMatchObject({ state: 'failed', reason: 'render-timeout', html: HTML })
    expect(fake.calls.destroyed).toBe(1)
  })
})
