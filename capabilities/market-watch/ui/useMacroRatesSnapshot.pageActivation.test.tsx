// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import { resetMacroRatesReadClockForTests, useMacroRatesSnapshot, type MacroRatesViewState } from './useMacroRatesSnapshot'

/**
 * 隐藏页签里的国债读也要停（2026-12-25）：页签虽常驻挂载，读者看不见它时这一读没人要，
 * 5 分钟一轮仍会排在主进程读口队列里。判据：隐藏时 query 不被调用；切回活动立即补读一次；
 * 激活过再切走只停表、不把已有的读数清空。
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

const ok = { state: 'available' as const, asOf: '2026-12-25T00:00:00.000Z', readings: [], spreads: [], caveats: [] }

function mount(active: boolean) {
  const query = vi.fn(async () => ok)
  // 读口必须是稳定引用：每次渲染新建一个对象会让 effect 重跑，读就会多一次（用例自己的坑）。
  const client = { query }
  let state: MacroRatesViewState | undefined
  let snapshot: unknown
  function Probe(): null {
    const view = useMacroRatesSnapshot({ client: client as never })
    state = view.state
    snapshot = view.snapshot
    return null
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const tree = (value: boolean): React.ReactElement =>
    createElement(PageActivationProvider, { active: value, children: createElement(Probe) })
  act(() => root!.render(tree(active)))
  return {
    query,
    state: () => state,
    snapshot: () => snapshot,
    setActive: (next: boolean) => act(() => { root!.render(tree(next)) })
  }
}

describe('国债读数：隐藏页签不读', () => {
  it('does not query while the tab is hidden', async () => {
    const page = mount(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000) })
    expect(page.query).not.toHaveBeenCalled()
  })

  it('reads immediately when the tab becomes active, then keeps its rows when hidden again', async () => {
    const page = mount(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(page.query).not.toHaveBeenCalled()

    page.setActive(true)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(page.query).toHaveBeenCalledTimes(1)
    expect(page.snapshot()).toBeDefined()

    page.setActive(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000) })
    expect(page.query).toHaveBeenCalledTimes(1)
    // 停表不清读数：切回来先看到上一次的表，不是加载态。
    expect(page.snapshot()).toBeDefined()
  })
})
