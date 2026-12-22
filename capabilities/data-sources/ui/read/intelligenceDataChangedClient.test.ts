import { describe, expect, it, vi } from 'vitest'

import { subscribeIntelligenceDataChanged } from './intelligenceDataChangedClient'

describe('subscribeIntelligenceDataChanged', () => {
  it('subscribes through the injected channel with the agreed event name and parses the payload', () => {
    const unsubscribe = vi.fn()
    const subscribe = vi.fn((_event: string, _listener: (data: unknown) => void) => unsubscribe)
    const listener = vi.fn()

    const stop = subscribeIntelligenceDataChanged(listener, subscribe)

    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(subscribe).toHaveBeenCalledWith('intelligence.dataChanged', expect.any(Function))
    const handler = subscribe.mock.calls[0]![1]
    handler({ panels: ['dashboard'], sources: ['alternative-fear-greed'] })
    expect(listener).toHaveBeenCalledWith({ panels: ['dashboard'], sources: ['alternative-fear-greed'] })
    expect(listener).toHaveBeenCalledTimes(1)

    stop()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('swallows a malformed payload instead of calling the listener', () => {
    let handler: ((data: unknown) => void) | undefined
    const subscribe = vi.fn((_event: string, next: (data: unknown) => void) => {
      handler = next
      return () => undefined
    })
    const listener = vi.fn()

    subscribeIntelligenceDataChanged(listener, subscribe)
    handler?.({ panels: 'dashboard' })
    expect(listener).not.toHaveBeenCalled()
  })

  it('does nothing when the host has no event channel', () => {
    // 不是桌面宿主（或通道没接上）时：不抛错、不重试，最多是「等兜底轮询」。
    expect(() => subscribeIntelligenceDataChanged(() => undefined)()).not.toThrow()
  })
})
