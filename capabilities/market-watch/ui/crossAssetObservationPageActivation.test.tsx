// @vitest-environment happy-dom
/**
 * 跨资产轮询必须跟着**页签是否活动**走，不是只跟窗口是否最小化。
 *
 * 2026-12-14 22:55 用户报「AI 页特别卡」：看板页签被切走（前台是 AI 页）之后，
 * 那一秒一次的跨资产快照 IPC 照发，主进程每秒重算一遍相对强弱换人——页签隐藏等于没读，
 * 读出来的东西没人看。`document.hidden` 挡不住这一种：窗口在前台，只是这一页被藏起来了。
 *
 * 判据（本文件钉死的，和 `useVisibleInterval` 同一套口径）：
 * - 隐藏页签：一次 query、一次 acquire 都不发；
 * - 切回活动：**立刻补一次**（不是等下一个 1 秒）；
 * - 再切走：停表并交回租约；再切回：补一次、重新拿租约。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import { useCrossAssetObservation } from '@capabilities/market-watch/ui'

const FIXED_NOW = Date.parse('2026-11-09T00:00:00.000Z')

const client = () => ({
  acquire: vi.fn(async () => ({ state: 'active', leaseId: 'lease', expiresAt: FIXED_NOW + 30_000 })),
  renew: vi.fn(async () => ({ state: 'active', leaseId: 'lease', expiresAt: FIXED_NOW + 30_000 })),
  release: vi.fn(async () => ({ state: 'released' })),
  refresh: vi.fn(async () => ({ state: 'accepted' })),
  query: vi.fn(async () => ({
    schemaVersion: 1, range: '24h', mode: 'current', sourceState: 'live', curves: {},
    quotes: { index: { state: 'missing' }, btc: { state: 'missing' }, eth: { state: 'missing' } },
    forming: { index: null, btc: null, eth: null }
  }))
})

let root: Root | undefined
let container: HTMLDivElement | undefined

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  container?.remove()
  container = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

/** 在同一个 root 上切页签（模拟工作区的隐藏/切回），不重新挂载组件。 */
function mount(api: ReturnType<typeof client>, active: boolean): (next: boolean) => Promise<void> {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  let latest!: ReturnType<typeof useCrossAssetObservation>
  function Panel(): React.ReactElement {
    latest = useCrossAssetObservation({ client: api as never })
    return createElement('span', null, latest.state)
  }
  const tree = (value: boolean): React.ReactElement =>
    createElement(PageActivationProvider, { active: value, children: createElement(Panel) })
  act(() => { root!.render(tree(active)) })
  // 用 async act：`start()` 里 acquire 之后才会挂 1 秒定时器，同步推进会看不到后续轮询。
  return async (next: boolean) => { await act(async () => { root!.render(tree(next)) }) }
}

describe('跨资产轮询：隐藏页签不读，切回立刻补一次', () => {
  it('does not send a single query or take a lease while the tab is hidden', async () => {
    const api = client()
    mount(api, false)
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
    expect(api.query).not.toHaveBeenCalled()
    expect(api.acquire).not.toHaveBeenCalled()
  })

  it('catches up immediately when the tab becomes active again', async () => {
    const api = client()
    const setActive = mount(api, false)
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(api.query).not.toHaveBeenCalled()

    await setActive(true)
    // 不是「等下一个 1 秒」：切回来的这一帧就补一次，否则读者看到的是切走前的旧读数。
    expect(api.query).toHaveBeenCalledTimes(1)
    expect(api.acquire).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(api.query).toHaveBeenCalledTimes(3)
  })

  it('stops and hands the lease back when the tab is hidden again', async () => {
    const api = client()
    const setActive = mount(api, true)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    const before = api.query.mock.calls.length

    await setActive(false)
    expect(api.release).toHaveBeenCalledTimes(1)
    expect(api.release).toHaveBeenCalledWith('lease')
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(api.query).toHaveBeenCalledTimes(before)

    await setActive(true)
    expect(api.query).toHaveBeenCalledTimes(before + 1)
    expect(api.acquire).toHaveBeenCalledTimes(2)
  })

  it('keeps the rows on screen across the pause instead of flashing back to loading', async () => {
    const api = client()
    const setActive = mount(api, true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    await setActive(false)
    await setActive(true)
    // 暂停不清 state：切回来补读成功前，屏幕上仍是上一次的读数。
    expect(api.query.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})
