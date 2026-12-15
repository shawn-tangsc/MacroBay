// @vitest-environment happy-dom
/**
 * 采样器只有三件事要守：立刻有一行、按间隔再来一行、停掉之后不再来。
 * 它本身不改任何渲染行为，所以用例也只断言这三件事，不挂 AppShell。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readRendererMemorySample, startMemorySampling } from './memorySampling'

const PREFIX = '[window.memory.renderer] '

let warn: ReturnType<typeof vi.spyOn>

const payloadOf = (call: number): Record<string, unknown> =>
  JSON.parse(String(warn.mock.calls[call]?.[0] ?? '').slice(PREFIX.length)) as Record<string, unknown>

beforeEach(() => {
  vi.useFakeTimers()
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('renderer memory sampling', () => {
  it('emits one line at once, one more per interval, and stops when asked', () => {
    document.body.append(document.createElement('div'))
    const stop = startMemorySampling({ enabled: true, intervalMs: 60_000, route: () => 'dashboard' })

    expect(warn).toHaveBeenCalledTimes(1)
    expect(payloadOf(0)).toMatchObject({
      event: 'window.memory.renderer',
      route: 'dashboard',
      domNodes: document.getElementsByTagName('*').length
    })

    vi.advanceTimersByTime(60_000)
    expect(warn).toHaveBeenCalledTimes(2)

    stop()
    vi.advanceTimersByTime(300_000)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('keeps heap fields honest: numbers when the engine exposes them, null otherwise', () => {
    const sample = readRendererMemorySample('any')
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory
    if (memory === undefined) {
      expect(sample.usedMB).toBeNull()
      expect(sample.totalMB).toBeNull()
    } else {
      expect(typeof sample.usedMB).toBe('number')
      expect(typeof sample.totalMB).toBe('number')
    }
  })

  it('writes nothing when disabled (production)', () => {
    const stop = startMemorySampling({ enabled: false })
    expect(warn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(600_000)
    expect(warn).not.toHaveBeenCalled()
    stop()
  })
})
