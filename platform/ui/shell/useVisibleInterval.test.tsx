// @vitest-environment happy-dom
/**
 * 兜底轮询的两道闸：窗口在后台、或这一页被隐藏为页签时，都不许走表。
 *
 * 判据（Chief 2026-12-09 定的 a）：页签不可见时 polling 不触发（计数为 0）；
 * 切回可见时**立刻补一次**，然后按间隔走。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import { useVisibleInterval } from './useVisibleInterval'

let root: Root | undefined
let container: HTMLDivElement | undefined

function Probe(props: { ticks: () => void }): null {
  useVisibleInterval(1_000, props.ticks)
  return null
}

/** 同一个 root 上切换 active——模拟页签被隐藏/切回，而不是重新挂载。 */
function mount(active: boolean, onTick: () => void): (next: boolean) => void {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  const tree = (value: boolean): React.ReactElement =>
    <PageActivationProvider active={value}><Probe ticks={onTick} /></PageActivationProvider>
  act(() => { root!.render(tree(active)) })
  return (next: boolean) => { act(() => { root!.render(tree(next)) }) }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  act(() => { root?.unmount() })
  root = undefined
  container?.remove()
  container = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('useVisibleInterval：隐藏页签不走表', () => {
  it('does not tick while the tab is hidden, resumes with one immediate tick', () => {
    const tick = vi.fn()
    const setActive = mount(false, tick)
    vi.advanceTimersByTime(10 * 60_000)
    expect(tick).not.toHaveBeenCalled()

    setActive(true)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(3_000)
    expect(tick).toHaveBeenCalledTimes(4)
  })

  it('keeps ticking on schedule while the tab stays active', () => {
    const tick = vi.fn()
    mount(true, tick)
    vi.advanceTimersByTime(5_000)
    expect(tick).toHaveBeenCalledTimes(5)
  })

  it('stops again when the tab is hidden', () => {
    const tick = vi.fn()
    const setActive = mount(true, tick)
    vi.advanceTimersByTime(2_000)
    const before = tick.mock.calls.length
    setActive(false)
    vi.advanceTimersByTime(10 * 60_000)
    expect(tick.mock.calls.length).toBe(before)
  })
})
