// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetMacroRatesReadClockForTests, useMacroRatesSnapshot } from './useMacroRatesSnapshot'
import type { MacroRatesViewState } from './useMacroRatesSnapshot'

/**
 * 2026-12-24 真机：冷启动主进程很忙时，第一次进辰龙工作台，国债收益率读口 10 秒墙钟先到，
 * 之后主进程才回来（日志：renderer 10s 超时，main 晚到 10.3s 回 available）。之前 await 的是
 * 带期限的包装，超时后原 promise 的答案没人接，卡片就一直是读不到，直到 5 分钟后下一轮。
 * 这里钉住：已经发出的读稍后回来必须把卡片落成 ready，并且超时后 5 秒会重读而不是等 5 分钟。
 */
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

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

describe('rates read late answer after the deadline', () => {
  it('a read answering after 10s still lands ready instead of staying unreadable', async () => {
    let resolveRead: ((value: unknown) => void) | undefined
    let state: MacroRatesViewState | undefined
    const client = { query: () => new Promise((resolve) => { resolveRead = resolve }) } as never
    function Probe(): null {
      state = useMacroRatesSnapshot({ client }).state
      return null
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(createElement(Probe)))
    await advance(10_000)
    expect(state).toBe('unavailable')
    await act(async () => {
      resolveRead?.({ state: 'available', asOf: '2026-12-24T00:00:00.000Z', readings: [], spreads: [], caveats: [] })
      await Promise.resolve()
    })
    expect(state).toBe('ready')
  })

  it('after a timeout it retries after 5s, not after the 5 minute daily cadence', async () => {
    let calls = 0
    let state: MacroRatesViewState | undefined
    const client = {
      query: () => {
        calls += 1
        return new Promise((resolve) => {
          if (calls > 1) resolve({ state: 'available', asOf: '2026-12-24T00:00:00.000Z', readings: [], spreads: [], caveats: [] })
        })
      }
    } as never
    function Probe(): null {
      state = useMacroRatesSnapshot({ client }).state
      return null
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(createElement(Probe)))
    await advance(10_000)
    expect(state).toBe('unavailable')
    await advance(5_000)
    expect(state).toBe('ready')
  })
})
