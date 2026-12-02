import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  isRendererFirstFrameMessage,
  markRendererFirstFrame,
  resetRendererFirstFrameForTests,
  waitForRendererFirstFrame
} from './rendererFirstFrame'

const firstFrameLine = (): string =>
  `[boot.mark.renderer] ${JSON.stringify({ mark: 'first-frame', at: 1_766_000_000_000, sinceEntry: 505 })}`

afterEach(() => {
  resetRendererFirstFrameForTests()
  vi.useRealTimers()
})

describe('renderer first-frame signal', () => {
  it('recognises the structured first-frame mark and nothing else', () => {
    expect(isRendererFirstFrameMessage(firstFrameLine())).toBe(true)
    // 别的打点、提到 first-frame 的自然语言、坏 JSON 都不算。
    expect(isRendererFirstFrameMessage('[boot.mark.renderer] {"mark":"renderer-loaded","at":1}')).toBe(false)
    expect(isRendererFirstFrameMessage('first-frame is slow today')).toBe(false)
    expect(isRendererFirstFrameMessage('[boot.mark.renderer] {not json')).toBe(false)
  })

  it('resolves a waiter when the frame is painted', async () => {
    const waiting = waitForRendererFirstFrame({ timeoutMs: 10_000 })
    markRendererFirstFrame()
    await expect(waiting).resolves.toBe('reached')
    // 已经到达之后再等，立刻返回，不再挂计时器。
    await expect(waitForRendererFirstFrame({ timeoutMs: 10_000 })).resolves.toBe('reached')
  })

  it('gives up at the deadline instead of blocking startup forever', async () => {
    vi.useFakeTimers()
    const waiting = waitForRendererFirstFrame({ timeoutMs: 50 })
    await vi.advanceTimersByTimeAsync(50)
    await expect(waiting).resolves.toBe('timeout')
  })

  it('wakes every waiter exactly once', async () => {
    const first = waitForRendererFirstFrame({ timeoutMs: 10_000 })
    const second = waitForRendererFirstFrame({ timeoutMs: 10_000 })
    markRendererFirstFrame()
    markRendererFirstFrame()
    await expect(Promise.all([first, second])).resolves.toEqual(['reached', 'reached'])
  })
})
