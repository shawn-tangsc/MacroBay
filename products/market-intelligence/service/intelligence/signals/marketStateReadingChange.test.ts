import { describe, expect, it } from 'vitest'

import { isModuleSignal } from '@capabilities/briefing/browser'
import { crossAssetReadingScenarios } from '@capabilities/market-watch/browser'
import {
  createReadingChangeSignalsQuery,
  readingChangeSignals,
  readingScenarioIds,
  type ReadingChangeTick,
  type ReadingLanded,
  type ReadingState
} from './marketStateReadingChange'

/**
 * §3 第 3 行「判读变化」：判的是**像的东西变了**，不是价格动了。
 *
 * 用例守四件事：
 *
 * 1. 只有「判读换了」才算一次；同一个判读连着两拍不许重复报。
 * 2. 「读到了但不像任何剧本」（`no-match`）是单独的码，不许混进「翻面」——用户点名要它独立，
 *    因为这是最该解释的一种情况。
 * 3. 读不到（缺腿／停更／窗口不判）不进这条规则：它不是「变了」。
 * 4. 翻回来是**再一次**变化，键不同。
 */
const TICK = '2026-11-28T01:15:00.000Z'
const NEXT_TICK = '2026-11-28T01:30:00.000Z'

const judged = (scenario: (typeof readingScenarioIds)[number]): ReadingState => ({ state: 'judged', scenario })
const noMatch: ReadingState = { state: 'no-match' }
const unreadable = (reason: 'legs-missing' | 'stale' | 'window-not-judged'): ReadingState => ({ state: 'unreadable', reason })
const landed = (scenario: (typeof readingScenarioIds)[number] | null): ReadingLanded => ({ scenario })

function tick(current: ReadingState, previous: ReadingLanded | null, bucketStart = TICK): ReadingChangeTick {
  return { tickBucketStart: bucketStart, current, previous }
}

describe('readingScenarioIds', () => {
  it('is the reading owner closed list, not a second vocabulary', () => {
    expect(readingScenarioIds).toEqual(crossAssetReadingScenarios.map(scenario => scenario.id))
  })
})

describe('readingChangeSignals', () => {
  it('reports one flip when a scenario turns into another', () => {
    const signals = readingChangeSignals(tick(judged('discount-rate'), landed('risk-off')))
    expect(signals).toHaveLength(1)
    const [signal] = signals
    expect(signal!.ruleId).toBe('reading-flip')
    expect(signal!.readiness).toBe('available')
    expect(signal!.asset).toBeNull()
    expect(isModuleSignal(signal!)).toBe(true)
    // 键 = 新判读 + 拍桶：同一判读不会在下一拍重报。
    expect(signal!.dedupeKey).toContain('reading-flip')
    expect(signal!.dedupeKey).toContain('discount-rate@2026-11-28T01:15:00.000Z')
  })

  it('reports the flip back as another change, with a key of its own tick', () => {
    const there = readingChangeSignals(tick(judged('discount-rate'), landed('risk-off')))
    const back = readingChangeSignals(tick(judged('risk-off'), landed('discount-rate'), NEXT_TICK))
    expect(back).toHaveLength(1)
    expect(back[0]!.dedupeKey).not.toBe(there[0]!.dedupeKey)
    expect(back[0]!.dedupeKey).toContain('risk-off@2026-11-28T01:30:00.000Z')
  })

  it('treats a first landed reading and a no-match predecessor as the same starting point', () => {
    // 未定 → 某个剧本：算一次。
    expect(readingChangeSignals(tick(judged('risk-on'), null))).toHaveLength(1)
    // no-match → 剧本：同一种「刚认出来」，算一次，不是 no-match 那条。
    const fromNoMatch = readingChangeSignals(tick(judged('risk-on'), landed(null)))
    expect(fromNoMatch).toHaveLength(1)
    expect(fromNoMatch[0]!.ruleId).toBe('reading-flip')
  })

  it('reports a scenario turning unlike any scenario as its own code, never as a flip', () => {
    const signals = readingChangeSignals(tick(noMatch, landed('risk-off')))
    expect(signals).toHaveLength(1)
    expect(signals[0]!.ruleId).toBe('reading-no-match')
    expect(signals.map(signal => signal.ruleId)).not.toContain('reading-flip')
  })

  it('reports a first reading that matches nothing, and stays quiet when it stays unmatched', () => {
    expect(readingChangeSignals(tick(noMatch, null))).toHaveLength(1)
    expect(readingChangeSignals(tick(noMatch, landed(null)))).toHaveLength(0)
  })

  it('says nothing for an unreadable tick: not reading is not a change', () => {
    for (const reason of ['legs-missing', 'stale', 'window-not-judged'] as const) {
      expect(readingChangeSignals(tick(unreadable(reason), landed('risk-off')))).toHaveLength(0)
      expect(readingChangeSignals(tick(unreadable(reason), null))).toHaveLength(0)
    }
  })

  it('does not repeat the same reading on the next tick', () => {
    const first = readingChangeSignals(tick(judged('risk-off'), landed('discount-rate')))
    expect(first).toHaveLength(1)
    // 下一拍还是同一个判读：上一拍已经落地成 risk-off，所以没有变化。
    expect(readingChangeSignals(tick(judged('risk-off'), landed('risk-off'), NEXT_TICK))).toHaveLength(0)
  })

  it('anchors a jittered tick on the bucket start', () => {
    const signals = readingChangeSignals(tick(judged('risk-on'), landed('risk-off'), '2026-11-28T01:15:00.183Z'))
    expect(signals).toHaveLength(1)
    expect(signals[0]!.observedAt).toBe(TICK)
    expect(isModuleSignal(signals[0]!)).toBe(true)
  })
})

describe('createReadingChangeSignalsQuery', () => {
  it('asks for the tick it was given and returns the batch with one rule window', async () => {
    const seen: string[] = []
    const query = createReadingChangeSignalsQuery({
      readTick: async ({ asOf }) => {
        seen.push(asOf)
        return tick(judged('risk-on'), landed('risk-off'))
      }
    })
    const entries = await query.query({ asOf: TICK })
    expect(seen).toEqual([TICK])
    expect(entries.map(entry => entry.signal.ruleId)).toEqual(['reading-flip'])
    expect(entries[0]!.window).toMatchObject({ unit: 'buckets', amount: 1 })
  })

  it('reports a failed read as unreadable legs, not as a quiet market', async () => {
    const query = createReadingChangeSignalsQuery({
      readTick: async () => {
        throw new Error('cross-asset-snapshot-unavailable')
      }
    })
    const entries = await query.query({ asOf: TICK })
    expect(entries.map(entry => entry.signal.ruleId).sort()).toEqual(['reading-flip', 'reading-no-match'])
    for (const entry of entries) expect(entry.signal.readiness).toBe('unavailable')
  })
})

/**
 * 证据里那两格（2026-12-10）：渲染层要能说成「从 A 变成 B」，而不是「从一种组合换成另一种」。
 *
 * 契约限制：`ModuleSignal['values']` 是 `Record<string, number>`，**写不了字符串**，所以证据里存的是
 * **序号 + 两个数字判据**；读者名仍由渲染层查 `readingScenarioIds` → `productText`（一处定义）。
 */
describe('判读变化的证据：渲染层要靠它说出前后剧本', () => {
  const changeOf = (current: ReadingState, previous: ReadingLanded | null) => {
    const [signal] = readingChangeSignals(tick(current, previous))
    return signal!.values
  }

  it('换成另一种：readingChange=0，前后两个序号都是真剧本，previousLanded=1', () => {
    const values = changeOf(judged('risk-on'), landed('risk-off'))
    expect(values.readingChange).toBe(0)
    expect(values.previousScenarioIndex).toBe(readingScenarioIds.indexOf('risk-off'))
    expect(values.scenarioIndex).toBe(readingScenarioIds.indexOf('risk-on'))
    expect(values.previousLanded).toBe(1)
  })

  it('凑不成组合：readingChange=1，新的那一格是 -1，且能看出之前落地过（previousLanded=1）', () => {
    const values = changeOf(noMatch, landed('crypto-specific'))
    expect(values.readingChange).toBe(1)
    expect(values.scenarioIndex).toBe(-1)
    expect(values.previousScenarioIndex).toBe(readingScenarioIds.indexOf('crypto-specific'))
    expect(values.previousLanded).toBe(1)
  })

  it('从来没落地过：序号同样是 -1，但 previousLanded=0——这一格就是「-1」的两种意思的分界', () => {
    const values = changeOf(judged('risk-on'), null)
    expect(values.readingChange).toBe(0)
    expect(values.previousScenarioIndex).toBe(-1)
    expect(values.previousLanded).toBe(0)
  })
})
