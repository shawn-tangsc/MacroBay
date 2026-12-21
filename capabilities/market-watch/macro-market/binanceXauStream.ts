import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'
import { goldLivePriceOf, type GoldLiveFailureCode } from './goldLivePolicy'
import type {
  GoldLiveScheduler, GoldLiveStream,
  GoldLiveStreamSnapshot, GoldLiveStreamState
} from './goldLiveStream'
import { binanceXauPolicy } from './binanceXauPolicy'

type BinancePriceFrame = Readonly<{
  e?: unknown
  E?: unknown
  s?: unknown
  p?: unknown
  T?: unknown
}>

function recordOf(value: unknown): BinancePriceFrame | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as BinancePriceFrame
    : undefined
}

/**
 * One public Binance price stream for XAUUSDT. The URL names the stream (`@aggTrade` on the
 * perpetual, `@trade` on spot), so there is no subscription or key to send; Binance's own
 * ping/pong keeps the socket alive. A malformed frame is dropped, never repaired.
 */
export function createBinanceXauStream(deps: Readonly<{
  platformWebSocket: PlatformWebSocketConstructor
  url: string
  now: () => number
  onState: (state: GoldLiveStreamState, failureCode?: GoldLiveFailureCode) => void
  scheduler?: GoldLiveScheduler
}>): GoldLiveStream {
  if (!deps.platformWebSocket) throw new Error('dependency-unavailable')
  const socket = new deps.platformWebSocket(deps.url)
  let disposed = false
  let state: GoldLiveStreamState = 'connecting'
  let failureCode: GoldLiveFailureCode | undefined
  let tick: Readonly<{ price: string; atMs: number }> | undefined

  const transition = (next: GoldLiveStreamState, failure?: GoldLiveFailureCode): void => {
    if (disposed) return
    state = next
    failureCode = failure
    try { deps.onState(next, failure) } catch { /* An observer cannot interrupt the stream. */ }
  }
  const fail = (code: GoldLiveFailureCode): void => {
    if (disposed) return
    transition('unavailable', code)
  }

  socket.onopen = () => { if (!disposed) state = 'connecting' }
  socket.onerror = () => fail('transport-unavailable')
  socket.onclose = () => fail('transport-unavailable')
  socket.onmessage = event => {
    if (disposed || state === 'unavailable') return
    const text = event.data
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > binanceXauPolicy.maxBodyBytes) return
    let payload: unknown
    try { payload = JSON.parse(text) } catch { return }
    const frame = recordOf(payload)
    if (frame === undefined) return
    if (frame.s !== binanceXauPolicy.symbol) return
    if (frame.e !== 'aggTrade' && frame.e !== 'trade') return
    const price = goldLivePriceOf(frame.p)
    if (price === undefined) return
    const now = deps.now()
    const stamped = typeof frame.T === 'number' ? frame.T : typeof frame.E === 'number' ? frame.E : now
    if (!Number.isSafeInteger(stamped) || stamped < 0) return
    tick = Object.freeze({ price, atMs: Math.min(Math.round(stamped), now) })
    transition('live')
  }

  return {
    snapshot(): GoldLiveStreamSnapshot {
      if (disposed) return Object.freeze({ state: 'unavailable', ...(failureCode ? { failureCode } : {}) })
      return Object.freeze({
        state,
        ...(tick ? { tick } : {}),
        ...(failureCode ? { failureCode } : {})
      })
    },
    close(): void {
      if (disposed) return
      disposed = true
      state = 'unavailable'
      socket.onopen = null; socket.onclose = null; socket.onerror = null; socket.onmessage = null
      try { socket.close() } catch { /* Closing an already-dead socket is not an error worth reporting. */ }
      tick = undefined
    }
  }
}
