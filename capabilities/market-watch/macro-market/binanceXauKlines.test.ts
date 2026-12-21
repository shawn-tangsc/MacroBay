import { describe, expect, it } from 'vitest'
import { binanceXauPolicy, parseBinanceXauKlines } from '@capabilities/market-watch'

const now = Date.UTC(2026, 11, 22, 5, 45)
const closedBar = (open: number, close: number) => [open, '1', '1', '1', String(close), '0', open + 300_000 - 1, '0', 1, '0', '0', '0']

describe('Binance XAU kline parser', () => {
  it('keeps closed bars, drops the forming bar, and accepts numeric strings', () => {
    const result = parseBinanceXauKlines([
      closedBar(Date.UTC(2026, 11, 22, 5, 40), 4180.5),
      closedBar(Date.UTC(2026, 11, 22, 5, 45), 4181.5) // still forming: closeTime is after now
    ], now)
    expect(result).toEqual({
      state: 'available',
      rows: 1,
      points: [{ atMs: Date.UTC(2026, 11, 22, 5, 40), value: 4180.5 }]
    })
  })

  it('reports an unsupported symbol and refuses malformed payloads', () => {
    expect(parseBinanceXauKlines({ code: -1121, msg: 'Invalid symbol.' }, now))
      .toEqual({ state: 'unavailable', failureCode: 'symbol-not-supported' })
    expect(parseBinanceXauKlines({ unexpected: true }, now))
      .toEqual({ state: 'unavailable', failureCode: 'response-invalid' })
    expect(parseBinanceXauKlines([['not-a-bar']], now))
      .toEqual({ state: 'available', rows: 0, points: [] })
    expect(binanceXauPolicy.symbol).toBe('XAUUSDT')
  })
})
