// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MacroRatesViewState } from '@capabilities/market-watch/ui'
import { resetMacroRatesReadClockForTests, useMacroRatesSnapshot } from '@capabilities/market-watch/ui'

/**
 * 2026-12-14 真机：国债卡停在「正在读取国债日频收益率…」老半天。
 *
 * 两个判据都在这一组：
 * - **10 秒墙钟**：桩永不返回，从第一次挂载算起推 10 000ms 必须落 `unavailable`；
 * - **时钟的持有者**：每 3 秒 unmount + mount，累计推到 10 秒仍必须落终态。把模块级时钟换成
 *   组件内 `useRef`，这条会红——证明测的是「谁持有开始时刻」，不是碰巧。
 */
const never = (): Promise<never> => new Promise<never>(() => undefined)
/** 与宿主一致：client 是稳定引用；换成每次渲染的新对象会把 effect 重跑成另一条路径。 */
const hangingClient = { query: never } as never

let root: Root | undefined
let host: HTMLDivElement | undefined

beforeEach(() => {
  resetMacroRatesReadClockForTests()
  vi.useFakeTimers()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  vi.useRealTimers()
})

function mountProbe(): { state: () => MacroRatesViewState | undefined } {
  let state: MacroRatesViewState | undefined
  function Probe(): null {
    state = useMacroRatesSnapshot({ client: hangingClient }).state
    return null
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(createElement(Probe)))
  return { state: () => state }
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

describe('rates read wall clock', () => {
  it('lands on unavailable at 10 000ms when the read never returns', async () => {
    const probe = mountProbe()
    await advance(9_999)
    expect(probe.state()).toBe('loading')
    await advance(1)
    expect(probe.state()).toBe('unavailable')
  })

  it('keeps the clock across unmount + mount: cumulative 10s still lands on unavailable', async () => {
    let probe = mountProbe()
    await advance(3_000)
    await act(async () => root!.unmount())
    probe = mountProbe()
    await advance(3_000)
    await act(async () => root!.unmount())
    probe = mountProbe()
    // 第三次挂载距第一次 6 秒：墙钟只剩 4 秒，不是从这一帧重新数 10 秒。
    await advance(4_000)
    expect(probe.state()).toBe('unavailable')
  })

  it('a late success after the deadline goes straight to ready and never back to loading', async () => {
    let resolveRead: ((value: unknown) => void) | undefined
    let state: MacroRatesViewState | undefined
    function Probe(): null {
      state = useMacroRatesSnapshot({
        client: { query: () => new Promise((resolve) => { resolveRead = resolve }) } as never
      }).state
      return null
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(createElement(Probe)))
    await advance(10_000)
    expect(state).toBe('unavailable')
    await act(async () => {
      resolveRead?.({ state: 'available', asOf: '2026-12-14T00:00:00.000Z', readings: [], spreads: [], caveats: [] })
      await Promise.resolve()
    })
    expect(state).toBe('ready')
  })

  it('a reader retry restarts the clock; a hung retry still lands on unavailable at its own 10s', async () => {
    let bump: (() => void) | undefined
    let state: MacroRatesViewState | undefined
    function Probe(): null {
      const [token, setToken] = useState(0)
      bump = () => setToken((value) => value + 1)
      state = useMacroRatesSnapshot({ client: hangingClient, refreshToken: token }).state
      return null
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(createElement(Probe)))
    await advance(5_000)
    act(() => bump?.())
    await advance(5_000)
    expect(state).toBe('loading')
    await advance(5_000)
    expect(state).toBe('unavailable')
  })

  it('does not clear the clock on a fast read failure: the 10s cap still bounds it', async () => {
    let state: MacroRatesViewState | undefined
    function Probe(): null {
      state = useMacroRatesSnapshot({ client: { query: () => Promise.reject(new Error('ipc broke')) } as never }).state
      return null
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(createElement(Probe)))
    await advance(9_999)
    expect(state).toBe('loading')
    await advance(1)
    expect(state).toBe('unavailable')
  })
})
