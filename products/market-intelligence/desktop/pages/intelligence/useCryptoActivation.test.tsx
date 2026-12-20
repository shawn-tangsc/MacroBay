// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { mockGetAgentView } = vi.hoisted(() => ({ mockGetAgentView: vi.fn() }))

vi.mock('@capabilities/data-sources/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capabilities/data-sources/ui')>()),
  intelligenceSourcesClient: { getAgentView: mockGetAgentView }
}))

import { useCryptoActivation } from './useCryptoActivation'
import { notifySettingsRevision } from '@capabilities/data-sources/ui'

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  mockGetAgentView.mockReset()
})

/** One provider with one dashboard source, which is all the count needs. */
const answeredView = {
  groups: [{
    groupId: 'spot-momentum',
    tier: 'required',
    sources: [{
      sourceId: 'coingecko-market',
      providerId: 'coingecko',
      displayName: 'CoinGecko',
      enabled: true,
      visibility: 'visible',
      readiness: 'live',
      panels: ['dashboard']
    }]
  }]
}

/** One more provider than `answeredView`, so a re-read shows up as a changed count. */
const widenedView = {
  groups: [
    answeredView.groups[0]!,
    {
      groupId: 'derivatives',
      tier: 'required',
      sources: [{
        sourceId: 'binance-futures',
        providerId: 'binance',
        displayName: 'Binance',
        enabled: true,
        visibility: 'visible',
        readiness: 'live',
        panels: ['dashboard']
      }]
    }
  ]
}

describe('useCryptoActivation', () => {
  it('carries a failed read as unavailable instead of an empty setup', async () => {
    mockGetAgentView.mockRejectedValue(new Error('bridge missing'))
    const page = await renderHook()
    await flush()
    expect(page.status()).toBe('unavailable')
  })

  it('treats an undefined view as a failed read, not as zero sources', async () => {
    mockGetAgentView.mockResolvedValue(undefined)
    const page = await renderHook()
    await flush()
    expect(page.status()).toBe('unavailable')
  })

  /**
   * 平台 IPC 在「运行时不可用」时**resolve** 一个 `{ ok: false, error: { code } }`（见
   * `platform/desktop/main/productIpcInvoker.ts`）：它是真值、却没有 `groups`。
   * 旧判据只问真值，于是把它当成合法视图交给投影，`for (const group of view.groups)` 当场抛，
   * 整页白屏。这些形状一律是「读不到」，不是「没配置」。
   */
  it.each([
    ['platform-unavailable 信封', { ok: false, error: { code: 'platform-unavailable' } }],
    ['空对象', {}],
    ['groups 为 null', { groups: null }],
    ['groups 不是数组', { groups: 'nope' }],
    ['state 式错误', { state: 'unavailable' }],
    ['null', null]
  ])('treats %s as a failed read, never as an empty setup', async (_label, shape) => {
    mockGetAgentView.mockResolvedValue(shape)
    const page = await renderHook()
    await flush()
    expect(page.status()).toBe('unavailable')
    // 读不到不许说成「还没配置来源」：那会把读者送去配一个已经配好的地方（0/0）。
    expect(page.counts()).toEqual({ enabled: undefined, total: undefined })
  })

  it('reports an answered empty view as ready, so the card can say "not configured"', async () => {
    mockGetAgentView.mockResolvedValue({ groups: [] })
    const page = await renderHook()
    await flush()
    expect(page.status()).toBe('ready')
    expect(page.counts()).toEqual({ enabled: '0', total: '0' })
  })

  it('retries by asking again, and a recovered read replaces the failed state', async () => {
    mockGetAgentView
      .mockRejectedValueOnce(new Error('request failed'))
      .mockResolvedValueOnce(answeredView)
    const page = await renderHook()
    await flush()
    expect(page.status()).toBe('unavailable')

    await act(async () => { page.retry() })
    await flush()

    expect(mockGetAgentView).toHaveBeenCalledTimes(2)
    expect(page.status()).toBe('ready')
    expect(page.counts()).toEqual({ enabled: '1', total: '1' })
  })

  it('re-reads the agent view when another surface revises the sources domain', async () => {
    mockGetAgentView.mockResolvedValueOnce(answeredView).mockResolvedValue(widenedView)
    const page = await renderHook()
    await flush()
    expect(page.counts()).toEqual({ enabled: '1', total: '1' })

    await act(async () => { notifySettingsRevision('sources', 'config-drawer') })
    await flush()

    expect(mockGetAgentView).toHaveBeenCalledTimes(2)
    expect(page.counts()).toEqual({ enabled: '2', total: '2' })
  })

  it('keeps the last reading on screen while the re-read is in flight', async () => {
    const pending: Array<(view: unknown) => void> = []
    mockGetAgentView
      .mockResolvedValueOnce(answeredView)
      .mockImplementationOnce(() => new Promise((resolve) => { pending.push(resolve) }))
    const page = await renderHook()
    await flush()
    expect(page.counts()).toEqual({ enabled: '1', total: '1' })

    await act(async () => { notifySettingsRevision('sources', 'config-drawer') })
    // A background toggle must not blank the card: the old reading stays until the new one lands.
    expect(page.status()).toBe('ready')
    expect(page.counts()).toEqual({ enabled: '1', total: '1' })

    await act(async () => { pending[0]!(widenedView) })
    await flush()

    expect(page.counts()).toEqual({ enabled: '2', total: '2' })
  })
})

async function renderHook() {
  const container = document.createElement('div')
  document.body.append(container)
  const localRoot = createRoot(container)
  root = localRoot
  await act(async () => localRoot.render(createElement(Harness)))
  return {
    retry: () => { container.querySelector<HTMLButtonElement>('[data-retry]')!.click() },
    status: () => container.querySelector('output')!.dataset.status,
    counts: () => {
      const output = container.querySelector('output')!
      return { enabled: output.dataset.enabled, total: output.dataset.total }
    }
  }
}

function Harness() {
  const { activation, retry } = useCryptoActivation()
  return createElement('div', null,
    createElement('output', {
      'data-status': activation.status,
      'data-enabled': activation.status === 'ready' ? String(activation.enabledSourceCount) : undefined,
      'data-total': activation.status === 'ready' ? String(activation.totalSourceCount) : undefined
    }),
    createElement('button', { 'data-retry': true, onClick: retry, type: 'button' }, 'retry'))
}

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}
