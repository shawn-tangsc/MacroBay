import { describe, expect, it } from 'vitest'

import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'
import {
  createMarketStateTickReader,
  readMarketStateTick,
  toMarketStateTickReading,
  type MarketStateTickReadDeps
} from './marketStateTickReading'
import { evaluateSharpMove, type SharpMoveLeg, type SharpMoveLegResult } from './marketStateSharpMove'
import { sharpMoveSignals } from './marketStateSignals'

/**
 * 读取口：从跨资产存量里取「本拍与上一拍那一刻的收盘」，五条腿 + `indexSource`。
 *
 * 这一层只回答一个问题的数据面：**这一刻的价格是多少**。三态必须分清——
 * 读到了 / 这一刻根本没有那根 K（缺口）/ 读失败。缺口不许填 0，也不许拿前一根借位：
 * 借用来的价会把「十分钟动了一下」算成一个从来没发生过的十五分钟收益，而读者看到的是一个正常数字。
 */
const TICK = '2026-11-28T01:15:00.000Z'
const PREVIOUS = '2026-11-28T01:00:00.000Z'
/** 拍的下一条 5 分钟 K：拿它冒充本拍就是借位。 */
const OFF_GRID = '2026-11-28T01:10:00.000Z'

const CRYPTO_SYMBOLS = ['QQQUSDT', 'BTCUSDT', 'ETHUSDT'] as const
const MACRO_SERIES = ['dxy-real', 'xau-usd'] as const

function bar(symbol: string, atMs: number, close: string): ClosedBar {
  return {
    symbol: symbol as ClosedBar['symbol'],
    barOpenMs: atMs - 300_000,
    barEndMs: atMs,
    open: close, high: close, low: close, close, volume: '1'
  }
}

const at = (instant: string) => new Date(Date.parse(instant)).toISOString()

/** 五条腿的两个时刻都在，且全是 100；传进来的键覆盖对应格子。 */
function allCloses(patch: Readonly<Record<string, string>> = {}): Record<string, string> {
  const base: Record<string, string> = {}
  for (const symbol of CRYPTO_SYMBOLS) {
    base[`${symbol}@${at(TICK)}`] = '100'
    base[`${symbol}@${at(PREVIOUS)}`] = '100'
  }
  return { ...base, ...patch }
}

function allMacro(patch: Readonly<Record<string, number>> = {}): Record<string, number> {
  const base: Record<string, number> = {}
  for (const seriesId of MACRO_SERIES) {
    base[`${seriesId}@${at(TICK)}`] = 100
    base[`${seriesId}@${at(PREVIOUS)}`] = 100
  }
  return { ...base, ...patch }
}

type DepsOptions = Readonly<{
  /** `SYMBOL@收盘时刻` → 收盘价。没有这个键 = 那一刻没有 K。 */
  closes?: Readonly<Record<string, string>>
  /** `seriesId@时刻` → 读数。没有这个键 = 那一刻没有读数。 */
  macro?: Readonly<Record<string, number>>
  /** 这些品种取样时抛错：整段读失败。 */
  unavailable?: readonly string[]
}>

function deps(options: DepsOptions = {}): MarketStateTickReadDeps {
  const closes = options.closes ?? {}
  const macro = options.macro ?? {}
  return {
    readClosedBar: ({ symbol, atMs }) => {
      if (options.unavailable?.includes(symbol)) throw new Error('cross-asset-store-unavailable')
      const close = closes[`${symbol}@${new Date(atMs).toISOString()}`]
      return close === undefined ? undefined : bar(symbol, atMs, close)
    },
    readMacroValue: ({ seriesId, atMs }) => macro[`${seriesId}@${new Date(atMs).toISOString()}`]
  }
}

function read(options: Readonly<{
  closes?: Readonly<Record<string, string>>
  macro?: Readonly<Record<string, number>>
  unavailable?: readonly string[]
  indexSource?: 'real' | 'proxy' | 'unavailable'
  previousTick?: string | null
}> = {}) {
  return readMarketStateTick({
    asOf: TICK,
    tickBucketStart: TICK,
    previousTickBucketStart: options.previousTick === undefined ? PREVIOUS : options.previousTick,
    indexSource: options.indexSource ?? 'proxy'
  }, deps({
    closes: allCloses(options.closes),
    macro: allMacro(options.macro),
    unavailable: options.unavailable
  }))
}

function judged(closes: ReturnType<typeof read>): readonly SharpMoveLegResult[] {
  return evaluateSharpMove(toMarketStateTickReading(closes))
}

function legOf(results: readonly SharpMoveLegResult[], leg: SharpMoveLeg): SharpMoveLegResult {
  const found = results.find(result => result.leg === leg)
  if (!found) throw new Error(`no result for ${leg}`)
  return found
}

describe('readMarketStateTick', () => {
  it('reads the close of the bar that closed at the tick instant, for every leg', () => {
    const closes = read({ closes: { [`BTCUSDT@${at(TICK)}`]: '101.5' } })
    expect(closes.tickBucketStart).toBe(TICK)
    expect(closes.previousTickBucketStart).toBe(PREVIOUS)
    expect(closes.indexSource).toBe('proxy')
    expect(closes.legs.btc).toEqual({ current: { state: 'read', close: 101.5 }, previous: { state: 'read', close: 100 } })
    expect(closes.legs.dxy).toEqual({ current: { state: 'read', close: 100 }, previous: { state: 'read', close: 100 } })
    expect(closes.legs.gold).toEqual({ current: { state: 'read', close: 100 }, previous: { state: 'read', close: 100 } })
    // 读进来的收益能一路判到规则层：BTC +1.5% 压线过。
    expect(legOf(judged(closes), 'btc').decision).toBe('passed')
  })

  it('reports a missing previous bar as a gap for that leg, and judges the other legs', () => {
    // 上一拍 BTC 没有那根 K：这不是「没动」，是「比不了」。
    const closes = read({ closes: { [`BTCUSDT@${at(TICK)}`]: '101.5', [`BTCUSDT@${at(PREVIOUS)}`]: undefined as never } })
    const reading = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: {
        [`BTCUSDT@${at(TICK)}`]: '101.5',
        [`ETHUSDT@${at(TICK)}`]: '100', [`ETHUSDT@${at(PREVIOUS)}`]: '100'
      },
      macro: { [`dxy-real@${at(TICK)}`]: 100, [`dxy-real@${at(PREVIOUS)}`]: 100 }
    }))
    expect(reading.legs.btc?.current).toEqual({ state: 'read', close: 101.5 })
    expect(reading.legs.btc?.previous).toEqual({ state: 'gap' })
    expect(closes.legs.btc).toBeDefined()
    const btc = legOf(judged(reading), 'btc')
    expect(btc.decision).toBe('unreadable')
    expect(btc.reason).toBe('missing-previous-close')
    // 别的腿没缺，照判；不是整拍作废。
    expect(legOf(judged(reading), 'eth').decision).toBe('quiet')
  })

  it('keeps a whole-leg read failure local to that leg', () => {
    const reading = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: allCloses({ [`BTCUSDT@${at(TICK)}`]: '101.5' }),
      macro: allMacro(),
      unavailable: ['ETHUSDT']
    }))
    expect(reading.legs.eth?.current).toEqual({ state: 'failed' })
    expect(reading.legs.eth?.previous).toEqual({ state: 'failed' })
    const results = judged(reading)
    expect(legOf(results, 'eth').reason).toBe('missing-close')
    expect(legOf(results, 'btc').decision).toBe('passed')
    // 读失败的那条腿仍然出一条信号（读不到不是安静），安静的四条不出。
    const signals = sharpMoveSignals(toMarketStateTickReading(reading))
    expect(signals.map(signal => signal.ruleId).sort()).toEqual(['sharp-move-btc', 'sharp-move-eth'])
    expect(signals.find(signal => signal.ruleId === 'sharp-move-eth')!.readiness).toBe('unavailable')
  })

  it('tells a zero close apart from a missing bar', () => {
    // 0.00 是读到了（坏值），不是缺口：两件事的补救办法不同，理由码不许混成一个。
    const zero = read({ closes: { [`BTCUSDT@${at(TICK)}`]: '0' } })
    expect(zero.legs.btc?.current).toEqual({ state: 'read', close: 0 })
    expect(legOf(judged(zero), 'btc').reason).toBe('invalid-close')

    const missing = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({ closes: { [`BTCUSDT@${at(PREVIOUS)}`]: '100' }, macro: allMacro() }))
    expect(missing.legs.btc?.current).toEqual({ state: 'gap' })
    expect(legOf(judged(missing), 'btc').reason).toBe('missing-close')
    // 两个理由必须不同：读者能做的事不一样。
    expect(legOf(judged(zero), 'btc').reason).not.toBe(legOf(judged(missing), 'btc').reason)
  })

  it('never borrows the neighbouring bar: the wrong instant is a gap', () => {
    // 只有 T−5 分钟收盘的那根：拿它当本拍就是把 10 分钟的变动说成 15 分钟的。
    const crypto = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: { [`BTCUSDT@${at(OFF_GRID)}`]: '101.5', [`BTCUSDT@${at(PREVIOUS)}`]: '100' },
      macro: allMacro()
    }))
    expect(crypto.legs.btc?.current).toEqual({ state: 'gap' })
    expect(legOf(judged(crypto), 'btc').decision).toBe('unreadable')

    // 宏观序列同理：那一刻没有读数就是缺口，不许沿用上一个读数。
    const macro = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: allCloses(),
      macro: { [`dxy-real@${at(OFF_GRID)}`]: 100, [`dxy-real@${at(PREVIOUS)}`]: 100 }
    }))
    expect(macro.legs.dxy?.current).toEqual({ state: 'gap' })
  })

  it('prefers the licensed dollar when that instant has it, and only then the basket', () => {
    const both = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: allCloses(),
      macro: {
        [`dxy-real@${at(TICK)}`]: 100, [`dxy-real@${at(PREVIOUS)}`]: 100,
        [`dxy-synthetic@${at(TICK)}`]: 200, [`dxy-synthetic@${at(PREVIOUS)}`]: 200
      }
    }))
    expect(both.legs.dxy).toEqual({ current: { state: 'read', close: 100 }, previous: { state: 'read', close: 100 } })

    // 真实美元在这一刻没有读数，才换合成那一条。
    const fallback = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: allCloses(),
      macro: { [`dxy-synthetic@${at(TICK)}`]: 200, [`dxy-synthetic@${at(PREVIOUS)}`]: 200 }
    }))
    expect(fallback.legs.dxy).toEqual({ current: { state: 'read', close: 200 }, previous: { state: 'read', close: 200 } })
  })

  it('hands the index source to the rule instead of guessing it downstream', () => {
    // 真实纳指 15 分钟才取一次：这一刻有那根 K 时也不判——理由不是「纳指读不到」。
    const real = read({ indexSource: 'real', closes: { [`USTEC@${at(TICK)}`]: '100', [`USTEC@${at(PREVIOUS)}`]: '100' } })
    expect(real.indexSource).toBe('real')
    expect(real.legs.index?.current).toEqual({ state: 'read', close: 100 })
    const index = legOf(judged(real), 'index')
    expect(index.decision).toBe('unreadable')
    expect(index.reason).toBe('index-real')

    // 真实纳指这一拍根本没有那根 K 时，理由仍是「不判」，不是「读不到」。
    const noBar = legOf(judged(read({ indexSource: 'real' })), 'index')
    expect(noBar.reason).toBe('index-real')

    // 同样的数据走代理时要能判。
    const proxy = read({ closes: { [`QQQUSDT@${at(TICK)}`]: '100.9' } })
    expect(legOf(judged(proxy), 'index').decision).toBe('passed')
  })

  it('reports a missing tick window as a discontinuous window, not as a quiet market', () => {
    const empty = readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: null, indexSource: 'unavailable'
    }, deps({}))
    expect(empty.legs.index).toEqual({ current: { state: 'failed' }, previous: { state: 'failed' } })
    // 整拍都不是「读到了」：规则层给的是「窗口不连续」。
    expect(judged(empty).every(result => result.decision === 'window-discontinuous')).toBe(true)
  })
})

describe('createMarketStateTickReader', () => {
  const TICK_ASOF = '2026-11-28T01:15:00.183Z'
  const TICK_BUCKET = '2026-11-28T01:15:00.000Z'
  const PREVIOUS_BUCKET = '2026-11-28T01:00:00.000Z'

  type StoreBar = Readonly<{ barOpenMs: number; barEndMs: number; close: string }>

  function reader(options: Readonly<{
    bars?: readonly (StoreBar & { symbol: string })[]
    macro?: Readonly<Record<string, number>>
    indexSource?: 'real' | 'proxy' | 'unavailable'
    throwFor?: string
    calls?: { store: { symbol: string; fromMs: number; toMs: number; asOfMs: number }[]; macro: { seriesId: string; fromMs: number; toMs: number }[] }
  }> = {}) {
    const bars = options.bars ?? []
    return createMarketStateTickReader({
      readStore: (input) => {
        options.calls?.store.push(input)
        if (options.throwFor === input.symbol) throw new Error('cross-asset-store-unavailable')
        return bars
          .filter(bar => bar.symbol === input.symbol && bar.barEndMs >= input.fromMs && bar.barEndMs <= input.toMs)
          .map(bar => ({
            symbol: bar.symbol as ClosedBar['symbol'],
            barOpenMs: bar.barOpenMs,
            barEndMs: bar.barEndMs,
            open: bar.close, high: bar.close, low: bar.close, close: bar.close, volume: '1'
          }))
      },
      readMacroSeries: (seriesId, fromMs, toMs) => {
        options.calls?.macro.push({ seriesId, fromMs, toMs })
        const value = options.macro?.[`${seriesId}@${new Date(toMs).toISOString()}`]
        return value === undefined ? [] : [{ atMs: toMs, value }]
      },
      readIndexSource: async () => options.indexSource ?? 'proxy'
    })
  }

  const barEnding = (symbol: string, endIso: string, close: string): StoreBar & { symbol: string } => ({
    symbol, barOpenMs: Date.parse(endIso) - 300_000, barEndMs: Date.parse(endIso), close
  })

  it('anchors the tick on the tick bucket and asks the store for exactly the bar closing there', async () => {
    const calls = { store: [] as { symbol: string; fromMs: number; toMs: number; asOfMs: number }[], macro: [] as { seriesId: string; fromMs: number; toMs: number }[] }
    const readTick = reader({
      // 本拍与上一拍各一根，其余腿故意不给：只验窗口与对齐。
      bars: [
        barEnding('BTCUSDT', TICK_BUCKET, '101.5'),
        barEnding('BTCUSDT', PREVIOUS_BUCKET, '100')
      ],
      calls
    })
    const reading = await readTick({ asOf: TICK_ASOF })
    expect(reading.tickBucketStart).toBe(TICK_BUCKET)
    expect(reading.previousTickBucketStart).toBe(PREVIOUS_BUCKET)
    // 读的是「收盘在这个拍桶的那一刻」的那根，窗口正好落在它自己的 open..end 上。
    expect(calls.store).toContainEqual({
      symbol: 'BTCUSDT', fromMs: Date.parse(TICK_BUCKET) - 300_000, toMs: Date.parse(TICK_BUCKET), asOfMs: Date.parse(TICK_ASOF)
    })
    expect(reading.legs.btc).toEqual({ close: 101.5, previousClose: 100 })
  })

  it('does not borrow a bar that merely brackets the instant', async () => {
    // 只有「开盘在拍桶那一刻、收盘在下一拍」的那根，和「早一拍收盘」的那根：
    // 拿前一根顶上来就是把 20 分钟的变动说成 15 分钟。
    const readTick = reader({
      bars: [
        { symbol: 'BTCUSDT', barOpenMs: Date.parse(TICK_BUCKET), barEndMs: Date.parse(TICK_BUCKET) + 300_000, close: '102' },
        barEnding('BTCUSDT', '2026-11-28T01:10:00.000Z', '101.4'),
        barEnding('BTCUSDT', PREVIOUS_BUCKET, '100')
      ]
    })
    const reading = await readTick({ asOf: TICK_ASOF })
    expect(reading.legs.btc).toBeUndefined()
  })

  it('passes the index source from the snapshot through to the reading', async () => {
    const readTick = reader({ indexSource: 'real' })
    const reading = await readTick({ asOf: TICK_ASOF })
    expect(reading.indexSource).toBe('real')
    expect(reading.legs.index).toBeUndefined()
  })

  it('takes the dollar from the licensed series first and only then from the basket', async () => {
    const both = await reader({
      macro: { [`dxy-real@${TICK_BUCKET}`]: 100, [`dxy-real@${PREVIOUS_BUCKET}`]: 100, [`dxy-synthetic@${TICK_BUCKET}`]: 200 }
    })({ asOf: TICK_ASOF })
    expect(both.legs.dxy).toEqual({ close: 100, previousClose: 100 })

    const fallback = await reader({ macro: { [`dxy-synthetic@${TICK_BUCKET}`]: 200, [`dxy-synthetic@${PREVIOUS_BUCKET}`]: 200 } })({ asOf: TICK_ASOF })
    expect(fallback.legs.dxy).toEqual({ close: 200, previousClose: 200 })
  })

  it('keeps a throwing store local to the one leg it was reading', async () => {
    const readTick = reader({
      bars: [barEnding('BTCUSDT', TICK_BUCKET, '101.5'), barEnding('BTCUSDT', PREVIOUS_BUCKET, '100')],
      throwFor: 'ETHUSDT'
    })
    const reading = await readTick({ asOf: TICK_ASOF })
    expect(reading.legs.btc).toEqual({ close: 101.5, previousClose: 100 })
    // 读失败的那条腿不出现（规则说读不到），其余腿不受牵连。
    expect(reading.legs.eth).toBeUndefined()
  })

  it('returns a reading with nothing in it when this tick has no data at all', async () => {
    const reading = await reader({})({ asOf: TICK_ASOF })
    expect(reading.legs).toEqual({})
    // 空读数不是「没动」：生产者会把它说成读不到，而不是安静。
    expect(sharpMoveSignals(reading)).toHaveLength(5)
  })
})

describe('toMarketStateTickReading', () => {
  it('drops a leg with no current bar, and keeps a leg whose previous bar is missing', () => {
    const reading = toMarketStateTickReading(readMarketStateTick({
      asOf: TICK, tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy'
    }, deps({
      closes: {
        [`BTCUSDT@${at(TICK)}`]: '101.5',
        [`ETHUSDT@${at(TICK)}`]: '100', [`ETHUSDT@${at(PREVIOUS)}`]: '100'
      },
      macro: { [`xau-usd@${at(TICK)}`]: 100, [`xau-usd@${at(PREVIOUS)}`]: 100 }
    })))
    // 本拍没有那根 K 的腿：整条出现不了（规则会说「读不到」），不在这里编一个 0。
    expect(reading.legs.index).toBeUndefined()
    expect(reading.legs.dxy).toBeUndefined()
    // 上一拍缺的腿仍交出去：规则说的是「上一拍这根缺」，和「本拍读不到」不是一句话。
    expect(reading.legs.btc).toEqual({ close: 101.5, previousClose: null })
    expect(reading.legs.eth).toEqual({ close: 100, previousClose: 100 })
    expect(reading.legs.gold).toEqual({ close: 100, previousClose: 100 })
  })
})

describe('leg read states on the tick reading', () => {
  it('keeps a failed read apart from a market gap', () => {
    // 三个状态：读到了 / 那一刻没交易（gap）/ 这次读取失败（failed）。合并成「没有」就把
    // 「该去查源」和「等下一拍」说成同一件事——缺腿恢复通知的正文正是靠这一列分的。
    const reading = toMarketStateTickReading(readMarketStateTick({
      asOf: TICK,
      tickBucketStart: TICK,
      previousTickBucketStart: '2026-11-28T01:00:00.000Z',
      indexSource: 'proxy'
    }, {
      readClosedBar: ({ symbol }) => {
        if (symbol === 'ETHUSDT') throw new Error('cross-asset-store-unreadable')
        if (symbol === 'QQQUSDT' || symbol === 'BTCUSDT') return { symbol, barEndMs: Date.parse(TICK), close: '100' } as never
        return undefined
      },
      readMacroValue: () => undefined
    }))
    expect(reading.legStates.index).toEqual({ state: 'read' })
    expect(reading.legStates.btc).toEqual({ state: 'read' })
    expect(reading.legStates.eth).toEqual({ state: 'missing', reason: 'failed' })
    expect(reading.legStates.dxy).toEqual({ state: 'missing', reason: 'gap' })
    expect(reading.legStates.gold).toEqual({ state: 'missing', reason: 'gap' })
  })
})
