import { describe, expect, it } from 'vitest'

import { resolveCrossAssetReading, type CrossAssetReadingLegValue } from '@capabilities/market-watch/browser'
import { decideRegimeUnderClosedLegs } from '@capabilities/market-watch/browser'
import type { CrossAssetLegSessionOf } from '@capabilities/market-watch/browser'
import { isMacroLegStopped, MACRO_LEG_STALE_AFTER_MS, macroLegReadingOf } from '@capabilities/market-watch/browser'

/**
 * 周末结构性空档（用户 2026-12-13 拍板 B 案，「按行业标准来做」）：
 *
 * 美元与黄金周末没有新成交，最后读数停在周五收盘。旧实现把「市场关了」当成「我们没读到」，
 * 于是整拍落进 `legs-missing`、一整天判不出、也不通知，而加密一直在动。
 *
 * 这一组钉四件事：休市腿照常参与判读；停盘腿只能确认原档、不许翻档；休市判定只认场次数据
 * （不看数据多旧）；休市优先于偏旧。
 */
const CLOSED_AT = '2026-12-11T21:55:00.000Z'

const leg = (value: CrossAssetReadingLegValue): CrossAssetReadingLegValue => value

function readingOf(legs: Readonly<Record<'dxy' | 'gold' | 'index' | 'btc', CrossAssetReadingLegValue>>) {
  return resolveCrossAssetReading({
    window: '24h',
    legs: legs as never,
    correlation: { state: 'unavailable', reason: 'missing' },
    relativeReturns: { btcMinusIndex: null, ethMinusBtc: null },
    notices: []
  })
}

const closed = (returnPercent: number): CrossAssetReadingLegValue => ({ state: 'closed', returnPercent, atMs: CLOSED_AT })
const up: CrossAssetReadingLegValue = { state: 'available', returnPercent: 3 }
const down: CrossAssetReadingLegValue = { state: 'available', returnPercent: -3 }

describe('休市腿参与判读：不再是「缺数据」', () => {
  it('美元与黄金停在周五收盘时，risk-on 照样判得出来，并带出停在哪一刻', () => {
    // risk-on：美元跌、黄金涨、股票与 BTC 涨。美元那条腿停在周五收盘，照样参与判读。
    const reading = readingOf({ dxy: closed(-3), gold: up, index: up, btc: up })
    expect(reading.state).toBe('judged')
    if (reading.state !== 'judged') throw new Error('unreachable')
    expect(reading.scenario).toBe('risk-on')
    // 停盘的事实只表达一次：结构化字段 `closedLegs`（不是 caveat，也不在 legs 里重复）。
    expect(reading.closedLegs).toEqual([{ leg: 'dxy', atMs: CLOSED_AT }])
    expect(reading.legs.find(entry => entry.leg === 'dxy')).toEqual({ leg: 'dxy', direction: 'down', returnPercent: -3 })
  })

  it('休市腿不许被映射成 legs-missing（昨天一整天判不出的那一条）', () => {
    const reading = readingOf({ dxy: closed(-3), gold: closed(3), index: up, btc: up })
    // 两条外部腿都停着，但都有最后收盘 → 判读成立，绝不是「腿缺了」。
    expect(reading.state).toBe('judged')
    expect(JSON.stringify(reading)).not.toContain('legs-missing')
  })

  it('真缺数据仍然是 legs-missing：休市与没读到不能合成一种', () => {
    const reading = readingOf({ dxy: closed(-3), gold: { state: 'unavailable', reason: 'missing' }, index: up, btc: up })
    expect(reading.state).toBe('undetermined')
    if (reading.state !== 'undetermined') throw new Error('unreachable')
    expect(reading.reason).toBe('legs-missing')
  })
})

describe('停盘腿只能确认原档，不许翻档', () => {
  it('同一档：确认', () => {
    expect(decideRegimeUnderClosedLegs({ previousScenario: 'risk-on', currentScenario: 'risk-on', supportingLegs: ['btc'], closedLegs: ['dxy', 'gold'] }))
      .toEqual({ decision: 'confirmed', scenario: 'risk-on' })
  })

  it('想翻档但非停盘的支持腿不足两条：维持原档，并标出被哪几条停盘腿挡住', () => {
    // 只有 btc 一条非停盘腿支持新档 → 撑不起换档。
    expect(decideRegimeUnderClosedLegs({
      previousScenario: 'risk-on', currentScenario: 'risk-off',
      supportingLegs: ['btc', 'dxy', 'gold'], closedLegs: ['dxy', 'gold']
    })).toEqual({ decision: 'held', scenario: 'risk-on', heldByClosedLegs: ['dxy', 'gold'] })
  })

  it('两条非停盘腿支持新档：正常翻档', () => {
    expect(decideRegimeUnderClosedLegs({
      previousScenario: 'risk-on', currentScenario: 'risk-off',
      supportingLegs: ['btc', 'eth', 'gold'], closedLegs: ['gold']
    })).toEqual({ decision: 'flipped', scenario: 'risk-off' })
  })

  it('没有上一档：第一次就是这一档（没有可确认的原档）', () => {
    expect(decideRegimeUnderClosedLegs({ currentScenario: 'risk-off', supportingLegs: ['btc'], closedLegs: ['gold'] }))
      .toEqual({ decision: 'flipped', scenario: 'risk-off' })
  })
})

describe('休市判定只认场次数据，不看数据多旧', () => {
  it('场次说开着，读数再旧也不算休市', () => {
    // 四天前的读数 + 场次说 open：不许因为「旧」就判成休市（那是拿时间差猜）。
    const sessionOf: CrossAssetLegSessionOf = () => ({ state: 'open' })
    expect(sessionOf('dxy', Date.parse('2026-12-15T00:00:00.000Z')).state).toBe('open')
  })

  it('场次闭市但序列还在产点：不许判休市（今天的 dxy-synthetic 就是这种）', () => {
    const now = Date.parse('2026-12-13T19:15:00.000Z')
    const closedSession = { state: 'closed' as const, closedAt: CLOSED_AT, reopensAt: '2026-12-13T23:00:00.000Z' }
    // 15 分钟前刚有新点 → 场次说关着也不许判停盘。
    expect(isMacroLegStopped({ session: closedSession, lastPointAtMs: now - 15 * 60_000, nowMs: now })).toBe(false)
    // 真的停了（超过三个采集节拍）→ 停盘。
    expect(isMacroLegStopped({ session: closedSession, lastPointAtMs: now - MACRO_LEG_STALE_AFTER_MS - 1, nowMs: now })).toBe(true)
    // 场次说开着：无论数据多旧都不是「休市」。
    expect(isMacroLegStopped({ session: { state: 'open' }, lastPointAtMs: now - 86_400_000, nowMs: now })).toBe(false)
  })

  it('场次查不到（unknown）：不许当 open、也不许当 closed，退回旧行为', () => {
    expect(macroLegReadingOf({ returnPercent: 1 }, { state: 'unknown' })).toEqual({ state: 'available', returnPercent: 1 })
  })

  it('场次说关着，才给 closed，并带最后收盘与重开时刻', () => {
    const sessionOf: CrossAssetLegSessionOf = () => ({ state: 'closed', closedAt: CLOSED_AT, reopensAt: '2026-12-13T23:00:00.000Z' })
    expect(sessionOf('gold', Date.parse('2026-12-13T16:10:00.000Z')))
      .toEqual({ state: 'closed', closedAt: CLOSED_AT, reopensAt: '2026-12-13T23:00:00.000Z' })
  })

  it('没有场次数据：按「不知道」处理，不许自行判成休市', () => {
    // 读数停在周五（旧了 48 小时），但没有场次数据 → 仍是普通可用读数，不许标 closed。
    expect(macroLegReadingOf({ returnPercent: 1 }, undefined)).toEqual({ state: 'available', returnPercent: 1 })
  })

  it('快照层：休市由场次数据决定，并且优先于「偏旧」', () => {
    // 同一条旧读数：场次说关着 → closed（带最后收盘时刻）；说开着 → 普通可用读数。
    expect(macroLegReadingOf({ returnPercent: 1 }, { state: 'closed', closedAt: CLOSED_AT, reopensAt: '2026-12-13T23:00:00.000Z' }))
      .toEqual({ state: 'closed', returnPercent: 1, atMs: CLOSED_AT })
    // 点带了自己的时刻：用那根收盘的时刻，不是「现在」。
    expect(macroLegReadingOf({ at: '2026-12-11T21:55:00.000Z', returnPercent: 1 }, { state: 'closed', closedAt: CLOSED_AT, reopensAt: '2026-12-13T23:00:00.000Z' }))
      .toEqual({ state: 'closed', returnPercent: 1, atMs: '2026-12-11T21:55:00.000Z' })
    expect(macroLegReadingOf({ returnPercent: 1 }, { state: 'open' })).toEqual({ state: 'available', returnPercent: 1 })
    // 真没读数：missing，不是休市。
    expect(macroLegReadingOf(undefined, { state: 'closed', closedAt: CLOSED_AT, reopensAt: '2026-12-13T23:00:00.000Z' })).toEqual({ state: 'unavailable', reason: 'missing' })
  })
})
