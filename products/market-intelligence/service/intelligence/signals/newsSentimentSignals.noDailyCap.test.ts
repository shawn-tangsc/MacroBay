import { describe, expect, it } from 'vitest'

import { createNewsSentimentSignalQuery } from './newsSentimentSignals'
import { queuedSignalEvidence, signalEvidenceJson } from '../../../contracts/moduleSignalEvidence'

/**
 * 新闻线**不设每日次数上限**（用户 2026-12-09）：「为什么要加？我都说了要放开，我要观察问题。」
 *
 * 前一天按 UTC 日截到 10 条的那两处（`newsSentimentTriggerPolicy.dailyEligibleLimit` 与扫描循环里的
 * `continue`）已经撤掉。这里留的是**反向守卫**：把上限加回去，下面第一条立刻红。
 *
 * 放开的是**量**，不是判据：另四条闸（档位、归并键、时新 3 小时、冷启动）一条不少，逐条钉在后面。
 */
const at = '2026-12-09T10:00:00.000Z'
const enabledAt = '2026-12-01T00:00:00.000Z'

function record(index: number, overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    itemId: `item-${index}`,
    sourceId: 'binance-square-news',
    title: `标题 ${index}`,
    publishedAt: '2026-12-09T09:00:00.000Z',
    scoredAt: '2026-12-09T09:59:00.000Z',
    polarity: 'bearish',
    strength: 4,
    // 触发闸 2026-12-13 起判 GDELT 量级：没有量级＝不知道，不排。
    impactGrade: { score: 20, magnitude: 8, sensitivity: 'high' },
    storyKey: `story:2026-12-09:item-${index}`,
    engine: 'model',
    ...overrides
  }
}

function queryWith(records: unknown[], enabled: string | undefined = enabledAt) {
  return createNewsSentimentSignalQuery({
    readRecent: () => records as never,
    readBaseline: () => enabled
  })
}

describe('新闻线不设每日次数上限（观察期拦量不拦判据）', () => {
  it('lets all 40 strong stories through — putting a daily cap back must turn this red', async () => {
    const records = Array.from({ length: 40 }, (_, index) => record(index))
    const signals = await queryWith(records).query({ asOf: at })
    expect(signals).toHaveLength(40)
    // 40 条按故事去重后的键必须逐条都在：截断会先丢掉尾部那几条。
    const keys = new Set(signals.map(entry => entry.signal.dedupeKey))
    expect(keys.size).toBe(40)
  })

  it('lets all 40 deep_read=yes stories through — no cap, and strength is not consulted', async () => {
    // 升级闸读本地模型：说得出「值得深读」就不再看强度（这里刻意把强度压到 1）。
    const records = Array.from({ length: 40 }, (_, index) => record(index, { strength: 1, deepRead: 'yes' }))
    expect(await queryWith(records).query({ asOf: at })).toHaveLength(40)
  })

  it('produces nothing for a story the local model declined', async () => {
    expect(await queryWith([record(1, { deepRead: 'no' })]).query({ asOf: at })).toHaveLength(0)
  })

  it('still applies the list threshold: a below-threshold magnitude produces no signal', async () => {
    // 判据是 `entersList`（magnitude ≥3）；不断言数字，只断言「不够就一条都不出」。
    const signals = await queryWith([record(1, { impactGrade: { score: 2, magnitude: 2 } })]).query({ asOf: at })
    expect(signals).toHaveLength(0)
  })

  it('still requires a story key: no key means no signal', async () => {
    const signals = await queryWith([record(1, { storyKey: undefined })]).query({ asOf: at })
    expect(signals).toHaveLength(0)
  })

  it('still applies the 3-hour freshness window', async () => {
    const stale = record(1, { publishedAt: '2026-12-09T06:00:00.000Z' })
    expect(await queryWith([stale]).query({ asOf: at })).toHaveLength(0)
  })

  it('still refuses everything published before automatic analysis was enabled', async () => {
    const signals = await queryWith([record(1)], '2026-12-10T00:00:00.000Z').query({ asOf: at })
    expect(signals).toHaveLength(0)
  })
})

/**
 * 第二条升级路径（用户 2026-12-10）：正文缺失的行在 `news_sentiment` 里**没有行**，
 * 所以它们只能从待升级表来。这里钉三件事：全都入队、去重按条目、时新窗照旧。
 */
describe('正文缺失升级（待升级表 → 信号）', () => {
  const escalation = (index: number, overrides: Readonly<Record<string, unknown>> = {}) => ({
    itemId: `item-${index}`,
    publishedAt: '2026-12-09T09:00:00.000Z',
    createdAt: '2026-12-09T09:10:00.000Z',
    bodyChars: 0,
    attempts: 1,
    ...overrides
  })

  const withEscalations = (rows: readonly unknown[]) => createNewsSentimentSignalQuery({
    readRecent: () => [],
    readBaseline: () => enabledAt,
    readEscalations: () => rows as never
  })

  it('turns every pending row into one signal, keyed by item', async () => {
    const rows = Array.from({ length: 40 }, (_, index) => escalation(index))
    const signals = await withEscalations(rows).query({ asOf: at })
    expect(signals).toHaveLength(40)
    expect(signals[0]!.signal.ruleId).toBe('body-missing')
    expect(new Set(signals.map(entry => entry.signal.dedupeKey)).size).toBe(40)
    expect(signals[0]!.signal.dedupeKey).toBe('item:item-0')
  })

  it('does not pre-judge freshness here — the module gate does, so a refusal still gets a ledger line', async () => {
    // 2026-12-11：生产者提前丢掉超窗行，真库上就成了「4 行待升级、账本 0 条」。
    const signals = await withEscalations([escalation(1, { publishedAt: '2026-12-09T05:00:00.000Z' })]).query({ asOf: at })
    expect(signals).toHaveLength(1)
    expect(signals[0]!.signal.ruleId).toBe('body-missing')
  })

  it('produces evidence the ledger actually accepts — an empty values object was rejected on the real machine', async () => {
    // 真机 2026-12-11：`SignalLedgerError: signal-evidence-shape-mismatch`。根因是账本证据要求
    // values **至少一项数字**（`isValues`），而升级信号当时给的是 `{}`。这条用例就是那道闸。
    const signals = await withEscalations([escalation(1)]).query({ asOf: at })
    expect(Object.keys(signals[0]!.signal.values)).toEqual(expect.arrayContaining(['bodyChars', 'attempts']))
    expect(() => signalEvidenceJson('queued', queuedSignalEvidence(signals))).not.toThrow()
  })

  it('emits nothing when the table is empty, and the leg simply does not exist when it is not wired', async () => {
    expect(await withEscalations([]).query({ asOf: at })).toHaveLength(0)
    expect(await queryWith([]).query({ asOf: at })).toHaveLength(0)
  })
})
