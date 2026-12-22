import { describe, expect, it } from 'vitest'
import { createBinanceXauLive } from '@capabilities/market-watch'

class FakeSocket {
  static last: FakeSocket | undefined
  url: string
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  closed = false
  constructor(url: string) { this.url = url; FakeSocket.last = this }
  send(): void {}
  close(): void { this.closed = true }
}

describe('Binance XAU live stream', () => {
  it('turns an aggTrade frame into the live gold tick and prefers the perpetual URL', async () => {
    const now = Date.UTC(2026, 11, 22, 5, 45)
    const live = createBinanceXauLive({
      resolveProfile: async () => ({ enabled: true }),
      createWebSocket: () => FakeSocket as never,
      now: () => now
    })
    await live.reconcile()
    const socket = FakeSocket.last!
    expect(socket.url).toContain('fstream.binance.com')
    socket.onmessage?.({ data: JSON.stringify({ e: 'aggTrade', s: 'XAUUSDT', p: 4182.5, T: now - 1000 }) })
    expect(live.snapshot()).toMatchObject({ state: 'live', tick: { price: '4182.5', atMs: now - 1000 } })
    await live.dispose()
    expect(socket.closed).toBe(true)
  })
})
