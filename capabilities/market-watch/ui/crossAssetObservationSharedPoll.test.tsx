// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useCrossAssetObservation } from '@capabilities/market-watch/ui'

/**
 * 同一份跨资产行情只许有一条读。
 *
 * 2026-12-14 用户报「从 AI 分析切回看板特别卡」：看板上两个消费者（子鼠卡的面板、驾驶舱的现价）
 * 各自调用本 hook，而它们拿到的是**同一个客户端实例**，于是同一份 24h 快照被两条 1 秒轮询各读一遍
 * ——每秒 2 次 acquire 租约 + 2 次 query，常驻翻倍。
 *
 * 判据（本文件钉死的）：同一个客户端带两个 hook → **1 次 acquire、每秒 1 次 query**；
 * 两个消费者都卸载后租约释放、定时器清零（不能因为共享而漏掉清理）。
 */

const FIXED_NOW = Date.parse('2026-11-09T00:00:00.000Z')

const client = () => ({
  acquire: vi.fn(async () => ({ state: 'active', leaseId: 'lease', expiresAt: FIXED_NOW + 30_000 })),
  renew: vi.fn(async () => ({ state: 'active', leaseId: 'lease', expiresAt: FIXED_NOW + 30_000 })),
  release: vi.fn(async () => ({ state: 'released' })),
  refresh: vi.fn(async () => ({ state: 'accepted' })),
  query: vi.fn(async () => ({
    schemaVersion: 1, range: '24h', mode: 'current', sourceState: 'live', curves: {},
    quotes: {
      index: { state: 'live', price: '100', tradedAtMs: 1, receivedAtMs: 1 },
      btc: { state: 'live', price: '101', tradedAtMs: 1, receivedAtMs: 1 },
      eth: { state: 'missing' }
    },
    forming: { index: null, btc: null, eth: null }
  }))
})

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

/** 两个消费者、同一个客户端：面板那一路与驾驶舱现价那一路。 */
async function renderTwo(api: ReturnType<typeof client>) {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  let panel!: ReturnType<typeof useCrossAssetObservation>
  let cockpit!: ReturnType<typeof useCrossAssetObservation>
  function Panel() { panel = useCrossAssetObservation({ client: api as never }); return createElement('span', null, 'panel') }
  function Cockpit() { cockpit = useCrossAssetObservation({ client: api as never }); return createElement('span', null, 'cockpit') }
  await act(async () => root!.render(createElement('div', null, createElement(Panel), createElement(Cockpit))))
  return { panel: () => panel, cockpit: () => cockpit }
}

describe('跨资产行情：一个客户端只开一条读', () => {
  it('shares one lease and one query per second between two consumers', async () => {
    vi.useFakeTimers()
    const api = client()
    const page = await renderTwo(api)
    expect(api.acquire).toHaveBeenCalledTimes(1)
    await act(async () => vi.advanceTimersByTimeAsync(3_000))
    expect(api.query).toHaveBeenCalledTimes(4) // 首帧 1 次 + 每秒 1 次 × 3
    // 两边看到的是同一份读数（不是各自一份、也不许一边有值一边没有）。
    expect(page.panel().snapshot?.quotes?.btc?.state).toBe('live')
    expect(page.cockpit().snapshot?.quotes?.btc?.state).toBe('live')
  })

  it('releases the shared lease and clears every timer once both consumers unmount', async () => {
    vi.useFakeTimers()
    const api = client()
    await renderTwo(api)
    await act(async () => root!.unmount())
    root = undefined
    expect(api.release).toHaveBeenCalledTimes(1)
    expect(api.release).toHaveBeenCalledWith('lease')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the other consumer reading when one of the two goes away', async () => {
    vi.useFakeTimers()
    const api = client()
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    function Panel() { useCrossAssetObservation({ client: api as never }); return createElement('span', null, 'panel') }
    function Cockpit() { useCrossAssetObservation({ client: api as never }); return createElement('span', null, 'cockpit') }
    await act(async () => root!.render(createElement('div', null, createElement(Panel), createElement(Cockpit))))
    expect(api.acquire).toHaveBeenCalledTimes(1)
    // 再挂、再卸一次：读数不中断，租约也不重开（另一路还在看）。
    await act(async () => root!.render(createElement('div', null, createElement(Panel))))
    expect(api.acquire).toHaveBeenCalledTimes(1)
    expect(api.release).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTimeAsync(1_000))
    expect(api.query.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

describe('跨资产行情：切窗口不打断另一路', () => {
  it('keeps the live quote readable while one consumer switches the chart window', async () => {
    // 面板切到 1H 时那份 24H 快照对**图**不再适用（hook 的 snapshot 会先空一拍），
    // 但驾驶舱现价要的是报价本身，不是曲线窗口：它读 `latest`，不许跟着变空。
    vi.useFakeTimers()
    const api = client()
    const page = await renderTwo(api)
    expect(page.cockpit().snapshot?.quotes?.btc?.state).toBe('live')
    await act(async () => page.panel().setRange('1h'))
    expect(page.panel().snapshot).toBeUndefined()
    // 驾驶舱现价走 `useCockpitQuote` → 读 `latest`（见 useCockpitQuote.ts），这里钉住那份读数还在。
    expect(page.cockpit().latest?.quotes?.btc?.state).toBe('live')
  })
})
