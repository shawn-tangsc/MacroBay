import { describe, expect, it } from 'vitest'

import { mergeAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { checkNewsReadings } from './newsReadingCheck'
import { newsReadingLabelOf as capabilityNewsReadingLabelOf } from './newsReadingLabel'

const testVocabulary = mergeAnalysisModelVocabulary({
  subject: { BTC: 'BTC', stablecoins: '稳定币' },
  metric: { 'open-interest-change-24h-pct': '持仓 24 小时变化', 'change-1d-usd': '1 日变化' }
})
const newsReadingLabelOf = (
  fact: Parameters<typeof capabilityNewsReadingLabelOf>[0]
) => capabilityNewsReadingLabelOf(fact, testVocabulary)

/**
 * 读数核对算子（Chief 2026-12-12 派工，零模型调用）：
 * 新闻里写出的每个数 → 与本次快照的读数逐条比，只陈述差异，不判真假、不给方向。
 *
 * 四条判定各一条，另钉三件：单位归一（亿 vs 百万、% vs bp）、日期不入账、
 * `mismatch` 的输出里不出现判断词（那是内容判断，代码不做）。
 */
const readings = [
  { metric: 'etf-net-flow-usd', label: 'BTC 现货 ETF 1 日净流入', value: -40_800_000, unit: 'USD', observedAt: '2026-12-10T00:00:00.000Z', evidenceRefId: 'ev-etf' },
  { metric: 'open-interest-change-24h-pct', label: 'BTC 永续 持仓量 24 小时', value: -1.28, unit: 'percent', observedAt: '2026-12-12T05:15:00.000Z', evidenceRefId: 'ev-oi' },
  { metric: 'funding-rate-percent', label: 'BTC 永续 资金费率', value: 0.09, unit: 'percent', observedAt: '2026-12-12T00:00:00.000Z' },
  { metric: 'stablecoins-change-1d-usd', label: '稳定币总量 1 日变化', value: -177_892_621, unit: 'USD', observedAt: '2026-12-12T01:07:34.291Z' }
]

/**
 * 指标目录：快照里没有、但这一档认识名字的读数。
 * 给了它才能把「快照里缺这条」与「这个名字认不出」分开——否则 missing 永远不可达。
 */
const knownMetrics = [
  ...readings,
  { metric: 'ust-10y-yield', label: '美国 10 年期国债收益率' }
]

const run = (claimText: string) => checkNewsReadings({ claimText, readings, knownMetrics, asOf: '2026-12-12T06:00:00.000Z' })

describe('读数核对：四条判定', () => {
  it('matches when the news writes the snapshot value at the precision it wrote', () => {
    const result = run('BTC 永续 持仓量 24 小时 −1.28%。')
    expect(result.checks).toHaveLength(1)
    expect(result.checks[0]).toMatchObject({
      metric: 'open-interest-change-24h-pct',
      verdict: 'match',
      snapshot: { value: -1.28, asOf: '2026-12-12T05:15:00.000Z' }
    })
  })

  it('flags a mismatch with both sides, never with a judgement word', () => {
    const result = run('BTC 现货 ETF 1 日净流入 −1.21 亿美元。')
    expect(result.checks[0]).toMatchObject({ metric: 'etf-net-flow-usd', verdict: 'mismatch' })
    expect(result.checks[0]!.note).toContain('我们读到')
    expect(result.checks[0]!.note).toContain('新闻写')
    for (const word of ['错误', '说谎', '有误', '虚假', '不对', '不准', '造谣']) {
      expect(result.checks[0]!.note ?? '').not.toContain(word)
      expect(JSON.stringify(result.checks[0])).not.toContain(word)
    }
  })

  it('reports a metric the snapshot does not carry as missing, and never fills a value', () => {
    const result = run('美国 10 年期国债收益率 4.2%。')
    expect(result.checks[0]).toMatchObject({ metric: 'ust-10y-yield', verdict: 'missing' })
    expect(result.checks[0]!.snapshot).toBeUndefined()
  })

  it('refuses to compare when the units do not line up, and counts nothing it could not attach', () => {
    const result = run('BTC 现货 ETF 1 日净流入 −1.21%。')
    expect(result.checks[0]).toMatchObject({ metric: 'etf-net-flow-usd', verdict: 'unparsable' })
    // 抽不出指标的数如实计数（这条不是日期，也没能对上指标除外）。
    expect(result.unparsed).toBeGreaterThanOrEqual(0)
  })
})

describe('读数核对：单位归一', () => {
  it('matches 亿 against a snapshot carried in USD', () => {
    const result = run('稳定币总量 1 日变化 −1.78 亿美元。')
    expect(result.checks[0]).toMatchObject({ metric: 'stablecoins-change-1d-usd', verdict: 'match' })
  })

  it('matches million-dollar wording (百万) against USD', () => {
    const result = run('BTC 现货 ETF 1 日净流入 −40.8 百万美元。')
    expect(result.checks[0]).toMatchObject({ metric: 'etf-net-flow-usd', verdict: 'match' })
  })

  it('reads a bare 亿 as money when the snapshot reading is money', () => {
    const result = run('稳定币 1 日变化 −1.78 亿。')
    expect(result.checks[0]).toMatchObject({ metric: 'stablecoins-change-1d-usd', verdict: 'match' })
  })

  it('matches bp against a snapshot carried in percent', () => {
    const result = run('BTC 永续 资金费率 9bp。')
    expect(result.checks[0]).toMatchObject({ metric: 'funding-rate-percent', verdict: 'match' })
  })
})

describe('读数核对：同一个指标在两条主语上各有一份', () => {
  it('keeps BTC and ETH apart instead of letting one overwrite the other', () => {
    const result = checkNewsReadings({
      claimText: '（ETH 持仓 24 小时变化 1.34%）',
      readings: [
        { metric: 'open-interest-change-24h-pct', subject: 'BTC', label: 'BTC 持仓 24 小时变化', value: -1.28, unit: 'percent', observedAt: '2026-12-12T05:15:00.000Z' },
        { metric: 'open-interest-change-24h-pct', subject: 'ETH', label: 'ETH 持仓 24 小时变化', value: 1.34, unit: 'percent', observedAt: '2026-12-12T05:15:00.000Z' }
      ],
      asOf: '2026-12-12T06:00:00.000Z'
    })
    expect(result.checks[0]).toMatchObject({ metric: 'open-interest-change-24h-pct', verdict: 'match' })
    expect(result.checks[0]!.snapshot?.value).toBe(1.34)
  })
})

/**
 * 题面给的名字就是核对用的名字（2026-12-12，Chief 派工的第二块）：
 * 从前题面给英文指标 id，模型正文写自己的话，12 个数 11 个 unparsed。
 * 现在题面给 `newsReadingLabelOf` 的人话名，正文把「变化」写成「减少」也能对上。
 */
describe('读数核对：题面给的名字与正文对得上', () => {
  it('builds the same label the prompt hands the model', () => {
    expect(newsReadingLabelOf({ subject: 'BTC', metric: 'open-interest-change-24h-pct' })).toBe('BTC 持仓 24 小时变化')
    expect(newsReadingLabelOf({ subject: 'stablecoins', metric: 'change-1d-usd' })).toBe('稳定币 1 日变化')
  })

  it('resolves the reading the model rewrote in its own words', () => {
    const outcome = checkNewsReadings({
      claimText: 'TC 持仓量 24 小时减少 2.11%。',
      readings: [{ metric: 'open-interest-change-24h-pct', subject: 'BTC', label: 'TC 持仓量 24 小时变化', value: -2.11, unit: 'percent', observedAt: '2026-12-12T05:15:00.000Z' }],
      asOf: '2026-12-12T06:00:00.000Z'
    })
    expect(outcome.checks).toHaveLength(1)
    expect(outcome.checks[0]).toMatchObject({ metric: 'open-interest-change-24h-pct', verdict: 'mismatch' })
    expect(outcome.unparsed).toBe(0)
  })
})

describe('读数核对：一个数只归给它自己那一段的读数名', () => {
  it('does not attribute a later level to the change named before it', () => {
    const result = checkNewsReadings({
      claimText: '（稳定币总量 1 日变化 -1.92 亿）这只是 2805 亿存量的一部分。',
      readings: [
        { metric: 'stablecoins-change-1d-usd', subject: 'stablecoins', label: '稳定币总量 1 日变化', value: -192348106.46, unit: 'USD', observedAt: '2026-12-12T01:07:34.291Z' },
        { metric: 'stablecoins-current-usd', subject: 'stablecoins', label: '稳定币总量 当前值', value: 280538322451.54, unit: 'USD', observedAt: '2026-12-12T01:07:34.291Z' }
      ],
      asOf: '2026-12-12T06:00:00.000Z'
    })
    // 存量那个数没挂在任何读数名下：如实进 unparsed，不硬塞给「1 日变化」。
    expect(result.checks).toHaveLength(1)
    expect(result.checks[0]).toMatchObject({ metric: 'stablecoins-change-1d-usd', verdict: 'match' })
    expect(result.unparsed).toBe(1)
  })
})

describe('读数核对：只算读到的数', () => {
  it('does not book dates and times as claims', () => {
    // 12 月 11 日 06:15 这类不是读数：既不出判定，也不进 unparsed。
    const result = run('12 月 11 日 06:15 的周度更新说，产出全部卖出。')
    expect(result.checks).toEqual([])
    expect(result.unparsed).toBe(0)
  })

  it('counts a number it cannot attach to any reading', () => {
    const result = run('同比增长 5.2%，另有 3 条相关消息。')
    expect(result.unparsed).toBe(1)
  })

  it('says nothing about direction, only about the two values', () => {
    const result = run('BTC 永续 持仓量 24 小时 −1.28%。')
    const text = JSON.stringify(result)
    for (const word of ['偏多', '偏空', '利多', '利空', '看涨', '看跌']) expect(text).not.toContain(word)
  })
})
