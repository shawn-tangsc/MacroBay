import { describe, expect, it } from 'vitest'

import { crossAssetContractPolicy } from '../../../contracts/crossAssetObservationContracts'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import {
  evaluateSharpMove,
  sharpMoveLegs,
  sharpMoveThresholdPercent,
  type SharpMoveIndexSource,
  type SharpMoveLeg,
  type SharpMoveLegInput,
  type SharpMoveLegResult
} from './marketStateSharpMove'

/**
 * §3 第 1 行「急动」的判据（用户 2026-11-27 / 2026-11-28 定）。
 *
 * 这些用例守的是**读者会不会被告知一件没发生的事**，不是分支覆盖率：
 * 边界差一位、把安静记成读不到、把漏拍当成没动、把真实纳指（15 分钟才取一次）当成能判到 15 分钟，
 * 任何一种都会让一次模型调用花在一件不存在的事情上，或者让一件真事被静默吞掉。
 */
const NOW = '2026-11-28T01:15:00.000Z'
const PREVIOUS = '2026-11-28T01:00:00.000Z'

/** 收益百分比 → 一对收盘价。价格取 100 起，测试里读起来就是百分比本身。 */
function closes(returnPercent: number, anchor = 100): SharpMoveLegInput {
  return { close: anchor * (1 + returnPercent / 100), previousClose: anchor }
}

function evaluate(
  legs: Partial<Record<SharpMoveLeg, SharpMoveLegInput>>,
  options: Readonly<{ previousTickBucketStart?: string | null; indexSource?: SharpMoveIndexSource }> = {}
): readonly SharpMoveLegResult[] {
  return evaluateSharpMove({
    tickBucketStart: NOW,
    previousTickBucketStart: options.previousTickBucketStart === undefined ? PREVIOUS : options.previousTickBucketStart,
    indexSource: options.indexSource ?? 'proxy',
    legs
  })
}

function legOf(results: readonly SharpMoveLegResult[], leg: SharpMoveLeg): SharpMoveLegResult {
  const found = results.find(result => result.leg === leg)
  if (!found) throw new Error(`no result for ${leg}`)
  return found
}

/** 五条腿各自的门槛：绝对 0.75%，相对 5 × 该腿 1 小时典型波动（1 小时带子，不换算到 15 分钟）。 */
describe('sharpMoveThresholdPercent', () => {
  it('takes the stricter of the absolute and the relative line, per leg', () => {
    // 相对线只从 flatPercent 那一份派生（本文件不另写一张带子表）：
    // 纳指 .10、BTC .30、ETH .40、美元 .06、黄金 .16，× 5 = 下面这些数。
    expect(sharpMoveThresholdPercent('index')).toEqual({ absolutePercent: 0.75, relativePercent: 0.5, binding: 'absolute' })
    expect(sharpMoveThresholdPercent('btc')).toEqual({ absolutePercent: 0.75, relativePercent: 1.5, binding: 'relative' })
    expect(sharpMoveThresholdPercent('eth')).toEqual({ absolutePercent: 0.75, relativePercent: 2, binding: 'relative' })
    expect(sharpMoveThresholdPercent('dxy')).toEqual({ absolutePercent: 0.75, relativePercent: 0.3, binding: 'absolute' })
    expect(sharpMoveThresholdPercent('gold')).toEqual({ absolutePercent: 0.75, relativePercent: 0.8, binding: 'relative' })
  })
})

describe('evaluateSharpMove', () => {
  it('passes a move that lands exactly on the absolute line', () => {
    // 美元：相对线 0.3% 比绝对线松，生效的是绝对线；正好 0.75% 算过——边界不许差一位。
    const dollar = legOf(evaluate({ dxy: closes(0.75) }), 'dxy')
    expect(dollar).toEqual({
      leg: 'dxy',
      decision: 'passed',
      returnPercent: 0.75,
      binding: 'absolute',
      thresholdPercent: 0.75,
      excessPercent: 0,
      // 没给上一拍状态时按「见到即新」处理：新命中。
      breakout: true
    })
  })

  it('passes a move that lands exactly on the relative line', () => {
    // BTC：相对线 1.5% 比绝对线严，正好 1.5% 算过。
    const btc = legOf(evaluate({ btc: closes(1.5) }), 'btc')
    expect(btc.decision).toBe('passed')
    expect(btc.binding).toBe('relative')
    expect(btc.thresholdPercent).toBe(1.5)
    expect(btc.excessPercent).toBe(0)
  })

  it('stays quiet when the absolute line is crossed but the stricter relative line is not', () => {
    // BTC 1.0%：过了 ±0.75%，但没到 1.5% 的相对线——取更严，所以不触发。
    const btc = legOf(evaluate({ btc: closes(1.0) }), 'btc')
    expect(btc.decision).toBe('quiet')
    expect(btc.binding).toBe('relative')
    expect(btc.excessPercent).toBeLessThan(0)
  })

  it('stays quiet when the relative line is crossed but the stricter absolute line is not', () => {
    // 纳指 0.6%：过了 0.5% 的相对线，但没到 0.75% 的绝对线——同样不触发。
    const index = legOf(evaluate({ index: closes(0.6) }), 'index')
    expect(index.decision).toBe('quiet')
    expect(index.binding).toBe('absolute')
    expect(index.excessPercent).toBeLessThan(0)
  })

  it('treats a drop as a move too, and keeps the sign on the return', () => {
    const dollar = legOf(evaluate({ dxy: closes(-0.75) }), 'dxy')
    expect(dollar.decision).toBe('passed')
    expect(dollar.returnPercent).toBe(-0.75)
    expect(dollar.excessPercent).toBe(0)
  })

  it('judges normally when the job fired late, because it compares tick buckets and not the wall clock', () => {
    // job 触发时刻带几百毫秒抖动：两个时刻都是 5 分钟桶的起点附近，落到桶起点后仍是正好一拍。
    // 若有人改回「拿触发时刻直接相减」，这条会变红（899.771 秒 ≠ 900 秒）——规则就静默失效了。
    const results = evaluateSharpMove({
      tickBucketStart: '2026-11-28T01:15:00.183Z',
      previousTickBucketStart: '2026-11-28T01:00:00.412Z',
      indexSource: 'proxy',
      legs: { btc: closes(1.5) }
    })
    expect(legOf(results, 'btc').decision).toBe('passed')
    expect(legOf(results, 'btc').returnPercent).toBe(1.5)
  })

  it('reports a missing previous tick as a discontinuous window, never as a quiet market', () => {
    const results = evaluate({ btc: closes(1.5), dxy: closes(0.01) }, { previousTickBucketStart: null })
    expect(results.map(result => result.leg)).toEqual(['index', 'btc', 'eth', 'dxy', 'gold'])
    for (const result of results) {
      expect(result.decision).toBe('window-discontinuous')
      expect(result.reason).toBe('no-previous-tick')
      // 没有可比的前一拍就没有收益可比：不许算出 0% 冒充「没动」。
      expect(result.returnPercent).toBeUndefined()
      expect(result.decision).not.toBe('quiet')
    }
  })

  it('reports a skipped tick as a discontinuous window instead of judging a longer move', () => {
    // 漏一拍：两拍之间成了 30 分钟。照 30 分钟判，等于把两拍的波动记成一拍的，还会让它永久漏判。
    const results = evaluate({ btc: closes(1.5) }, { previousTickBucketStart: '2026-11-28T00:45:00.000Z' })
    for (const result of results) {
      expect(result.decision).toBe('window-discontinuous')
      expect(result.reason).toBe('tick-gap')
      expect(result.returnPercent).toBeUndefined()
    }
  })

  it('keeps an unreadable leg unreadable while the other legs are still judged', () => {
    const results = evaluate({ btc: closes(1.5), dxy: closes(0.01) })
    const gold = legOf(results, 'gold')
    expect(gold.decision).toBe('unreadable')
    expect(gold.reason).toBe('missing-close')
    expect(gold.decision).not.toBe('quiet')
    // 一条腿读不到，不许把整拍作废：BTC 照样判。
    expect(legOf(results, 'btc').decision).toBe('passed')
    expect(legOf(results, 'dxy').decision).toBe('quiet')
  })

  it('reports a missing previous close for a leg as unreadable', () => {
    const gold = legOf(evaluate({ gold: { close: 101, previousClose: null } }), 'gold')
    expect(gold.decision).toBe('unreadable')
    expect(gold.reason).toBe('missing-previous-close')
  })

  it('reports a non-positive close as unreadable instead of computing a return from it', () => {
    const gold = legOf(evaluate({ gold: { close: 100, previousClose: 0 } }), 'gold')
    expect(gold.decision).toBe('unreadable')
    expect(gold.reason).toBe('invalid-close')
  })

  it('does not judge the index while the real cash index answers the row', () => {
    // 真实纳指是 15 分钟才取一次：5 分钟网格有缺口，拿缺口能算出一个假收益。
    const real = legOf(evaluate({ index: closes(0.9) }, { indexSource: 'real' }), 'index')
    expect(real.decision).toBe('unreadable')
    expect(real.reason).toBe('index-real')
    expect(real.returnPercent).toBeUndefined()
    // 同一条腿走代币化代理时可以判，同样的收益是过的（0.9% > 绝对线 0.75%）。
    const proxy = legOf(evaluate({ index: closes(0.9) }, { indexSource: 'proxy' }), 'index')
    expect(proxy.decision).toBe('passed')
    expect(proxy.binding).toBe('absolute')
  })

  it('judges every leg by its own band, one tick at a time', () => {
    const results = evaluate({
      index: closes(0.01), btc: closes(0.01), eth: closes(2.1), dxy: closes(0.01), gold: closes(0.9)
    })
    expect(results.map(result => [result.leg, result.decision])).toEqual([
      ['index', 'quiet'],
      ['btc', 'quiet'],
      ['eth', 'passed'],
      ['dxy', 'quiet'],
      ['gold', 'passed']
    ])
    // 同样的 0.9%：黄金过线（相对线 0.8%），BTC 不过线（相对线 1.5%）——判据是腿自己的带子。
    expect(legOf(results, 'gold').binding).toBe('relative')
    expect(legOf(results, 'btc').thresholdPercent).toBe(1.5)
  })
})

describe('the leg closed set is the contract chart lines', () => {
  it('is one list, not a second spelling', () => {
    // 图上多一条腿、规则少一条腿时不会有任何地方报错——所以两边必须是同一份。
    expect(sharpMoveLegs).toBe(crossAssetContractPolicy.chartLines)
    expect([...sharpMoveLegs]).toEqual(['index', 'btc', 'eth', 'dxy', 'gold'])
  })

  it('keeps the wire on the curve grid, and the 15-minute spacing in the rule', () => {
    // 拍桶 = 扫描那一次的 5 分钟桶起点（与曲线同一张绝对网格）；15 分钟是规则自己判的两拍间隔。
    // 拿 900 000 去校验线上时刻，会把扫描合法落在 :05/:10 的拍桶判成非法。
    expect(crossAssetContractPolicy.intervalMs).toBe(300_000)
    expect(analysisSchedulePolicy.tickIntervalMs).toBe(crossAssetContractPolicy.intervalMs * 3)
  })
})
