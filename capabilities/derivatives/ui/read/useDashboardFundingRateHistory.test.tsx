// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DashboardFundingRateHistoryState } from '../../model/dashboardFundingRateHistoryModel'
import { FUNDING_RATE_HISTORY_RETRY_DELAYS_MS, useDashboardFundingRateHistory } from './useDashboardFundingRateHistory'

const asOf = '2026-10-31T14:45:00.000Z'

let latest: DashboardFundingRateHistoryState | undefined

function Probe(props: Readonly<{ client: { query: (input: { asOf: string }) => Promise<unknown> }; disabled?: boolean; waiting?: boolean }>) {
  latest = useDashboardFundingRateHistory({
    client: props.client, now: () => new Date(asOf),
    ...(props.disabled === undefined ? {} : { disabled: props.disabled }),
    ...(props.waiting === undefined ? {} : { waiting: props.waiting })
  })
  return null
}

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  latest = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function renderProbe(client: { query: (input: { asOf: string }) => Promise<unknown> }) {
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(createElement(Probe, { client })) })
  return latest
}

describe('funding rate hook first read', () => {
  it('stays loading while the read is in flight, before the card says the rate is unavailable', async () => {
    let settle: ((value: unknown) => void) | undefined
    const client = { query: () => new Promise<unknown>((resolve) => { settle = resolve }) }
    const state = await renderProbe(client)
    // The card draws the funding half of the same panel as the positioning half, so a first
    // paint that already claims "no rate" would flash a failure next to a card still waiting.
    expect(state).toMatchObject({ state: 'loading' })
    await act(async () => { settle!({ state: 'empty', asOf }) })
    expect(latest).toMatchObject({ state: 'empty' })
  })

  it('becomes unavailable only when the read actually rejects', async () => {
    const state = await renderProbe({ query: async () => { throw new Error('ipc down') } })
    expect(state).toMatchObject({ state: 'unavailable' })
  })
})
describe('a cell the host decided not to read is a terminal state', () => {
  it('answers unavailable instead of loading forever', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    roots.push(root)
    await act(async () => { root.render(createElement(Probe, { client: { query: async () => ({}) }, disabled: true })) })
    expect(latest?.state).toBe('unavailable')
  })

  it('keeps loading while the enable table has not been read', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    roots.push(root)
    await act(async () => { root.render(createElement(Probe, { client: { query: async () => ({}) }, waiting: true, disabled: true })) })
    expect(latest?.state).toBe('loading')
  })
})

const availableResult = {
  state: 'available', asOf,
  btc: [{ observedAt: '2026-10-31T14:00:00.000Z', ratePercent: 0.01 }],
  eth: [{ observedAt: '2026-10-31T14:00:00.000Z', ratePercent: -0.02 }]
}

async function renderWithFakeTimers(client: { query: (input: { asOf: string }) => Promise<unknown> }) {
  const container = document.createElement('div')
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(createElement(Probe, { client })) })
  await act(async () => { await Promise.resolve() })
  return root
}

describe('funding rate hook recovery: 读失败后有限次自动重读（详情页不再永远未接）', () => {
  it('首次读失败 → 自动重读成功 → 状态恢复 available，并只记一行带原因的失败日志', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const query = vi.fn()
      .mockRejectedValueOnce(new Error('ipc down'))
      .mockResolvedValueOnce(availableResult)
    await renderWithFakeTimers({ query })
    expect(latest).toMatchObject({ state: 'unavailable' })
    expect(query).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(FUNDING_RATE_HISTORY_RETRY_DELAYS_MS[0]!) })
    expect(query).toHaveBeenCalledTimes(2)
    expect(latest).toMatchObject({ state: 'available' })
    expect(latest?.state === 'available' ? latest.btc[0]?.ratePercent : undefined).toBe(0.01)
    expect(warn).toHaveBeenCalledTimes(1)
    const logged = JSON.parse(String(warn.mock.calls[0]?.[0])) as { marker: string; reason: string; willRetry: boolean }
    expect(logged).toEqual({ marker: 'MI_FUNDING_RATE_HISTORY_READ_FAILED', reason: 'ipc down', willRetry: true })
  })

  it('10 秒期限超时（主进程卡顿）→ unavailable → 自动重读成功恢复', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const query = vi.fn()
      .mockImplementationOnce(() => new Promise<unknown>(() => undefined))
      .mockResolvedValueOnce(availableResult)
    await renderWithFakeTimers({ query })
    expect(latest).toMatchObject({ state: 'loading' })

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(latest).toMatchObject({ state: 'unavailable' })
    expect(query).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(FUNDING_RATE_HISTORY_RETRY_DELAYS_MS[0]!) })
    expect(query).toHaveBeenCalledTimes(2)
    expect(latest).toMatchObject({ state: 'available' })
    expect(warn).toHaveBeenCalledTimes(1)
    const logged = JSON.parse(String(warn.mock.calls[0]?.[0])) as { marker: string; reason: string; willRetry: boolean }
    expect(logged.marker).toBe('MI_FUNDING_RATE_HISTORY_READ_FAILED')
    expect(logged.reason).toBe('query-deadline')
    expect(logged.willRetry).toBe(true)
  })

  it('真不可用：重读次数有上限，耗尽后保持 unavailable，日志只一行不刷屏', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const query = vi.fn().mockRejectedValue(new Error('ipc down'))
    await renderWithFakeTimers({ query })
    for (const delay of FUNDING_RATE_HISTORY_RETRY_DELAYS_MS) {
      await act(async () => { await vi.advanceTimersByTimeAsync(delay) })
    }
    expect(query).toHaveBeenCalledTimes(1 + FUNDING_RATE_HISTORY_RETRY_DELAYS_MS.length)
    expect(latest).toMatchObject({ state: 'unavailable' })
    expect(warn).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(query).toHaveBeenCalledTimes(1 + FUNDING_RATE_HISTORY_RETRY_DELAYS_MS.length)
    expect(latest).toMatchObject({ state: 'unavailable' })
  })

  it('empty 结果不触发重读；loading 在读返回前不重读', async () => {
    vi.useFakeTimers()
    const query = vi.fn()
      .mockImplementationOnce(() => new Promise<unknown>((resolve) => {
        // 第一次读先挂起，验证 loading 期间不会重读。
        setTimeout(() => resolve({ state: 'empty', asOf }), 50)
      }))
    await renderWithFakeTimers({ query })
    expect(latest).toMatchObject({ state: 'loading' })
    await act(async () => { await vi.advanceTimersByTimeAsync(60) })
    expect(latest).toMatchObject({ state: 'empty' })
    expect(query).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(query).toHaveBeenCalledTimes(1)
    expect(latest).toMatchObject({ state: 'empty' })
  })
})
