import { describe, expect, it } from 'vitest'

import { CALENDAR_EVENT_FACT_CAP, calendarEventFactsOf, calendarEventSlicesOf, profileSlicesOf, renderSessionSliceLines } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'
import { sessionOpenSlicesOf } from '@capabilities/market-open'
import { CALENDAR_QUESTION_FAMILIES, calendarEventProfile, fearGreedProfile } from '../analysis-runtime/analysisSessionProfiles'

/**
 * 每问只带它需要的那几样（用户 17:3x）。最要紧的是 Q3：只取 24 小时内的在场事件，
 * 不再把整份日历塞进去。
 */
const fact = (metric: string, asOf: string | null, value: unknown = '1') => ({ metric, value, unit: null, observedAt: asOf, ...(asOf === null ? {} : { asOf }) })
/** `scheduled-at` 的 `value` 就是**发布时刻**（不是 colleted 时刻）：Q3 按它判待发布/已发布。 */
const scheduleFact = (at: string, observedAt: string) =>
  ({ metric: 'scheduled-at', value: at, unit: null, observedAt, asOf: observedAt })

describe('盘口五问的读数切片', () => {
  it('gives the past-8-hours question only 8-hour readings', () => {
    const slices = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('price-return-8h', '2026-12-06T08:42:00.000Z', 2.79),
        // 别的窗口不许进这一问：给了它，模型就会拿 24 小时的数说成 8 小时。
        fact('price-return-2h', '2026-12-06T08:42:00.000Z'),
        fact('price-return-24h', '2026-12-06T08:42:00.000Z'),
        fact('funding-rate-percent', '2026-12-06T08:00:00.000Z'),
        fact('etf-net-flow-usd', '2026-12-05T00:00:00.000Z')
      ]
    })
    const byId = new Map(slices.map(slice => [slice.id, slice.facts.map(f => f.metric)]))
    expect(byId.get('previous')).toEqual(['price-return-8h'])
    expect(byId.get('judgement')).toEqual(['funding-rate-percent', 'etf-net-flow-usd'])
    expect(byId.get('plan')).toEqual([])
    expect(byId.get('chip')).toEqual([])
  })

  it('renders each reading as one human line and never leaks internal fields', () => {
    const lines = renderSessionSliceLines({
      facts: [{
        metric: 'price-return-15m', value: 0.1285, unit: 'percent', observedAt: '2026-12-06T10:10:00.000Z',
        subject: 'BTC', sourceLabel: 'binance-futures-positioning',
        evidenceRefId: 'query:binance-futures-positioning:cross-asset:BTC:price-return-15m:2026-12-06T10:10:00.000Z:172'
      }],
      factHandleById: new Map([['mi-fact-1', 'f1']]),
      evidenceHandleById: new Map([['query:binance-futures-positioning:cross-asset:BTC:price-return-15m:2026-12-06T10:10:00.000Z:172', 'e172']]),
      metricName: () => '15 分钟收益',
      clock: (iso) => iso.slice(11, 16)
    })
    // 精度按 2026-12-13 口径：两位小数（0.1285 → 0.13）。此前写「原始精度原样给」，
    // 2026-12-15 按 Chief 定的同一口径统一：读者看到的数与图上一致，不是账本原值。
    // 「读数截至」：2026-12-09 起明写，别让模型把读数时刻当成发布时刻。
    // 证据句柄 `[eN]` 与来源名不进这一行（2026-12-13：这一行会原样出现在读者的会话里，是读者话不是账本行）。
    expect(lines).toEqual(['BTC 15 分钟收益 0.13%，读数截至 10:10'])
    // 内部字段一个都不许出现在消息里。
    for (const banned of ['factId', 'comparability', 'confidence', 'freshness', 'asOf', 'domain']) {
      expect(lines[0]).not.toContain(banned)
    }
  })

  it('keeps a funding rate that two decimals would have flattened to zero', () => {
    // 2026-12-08 真机：BTC 费率 0.000178% 被裁成「0%」，模型只能写「报 0%」。
    const lines = renderSessionSliceLines({
      facts: [{ metric: 'funding-rate-percent', value: -0.002168, unit: 'percent', observedAt: '2026-12-07T00:00:00.000Z', subject: 'BTC', evidenceRefId: 'e1' }],
      factHandleById: new Map(),
      evidenceHandleById: new Map([['e1', 'e1']]),
      metricName: () => '资金费率',
      clock: (iso) => iso.slice(11, 16)
    })
    // 2026-12-13 口径：绝对值 < 0.01 保留**第一位有效数字** → -0.002（不是 -0.0022，也不是 0）。
    expect(lines[0]).toContain('-0.002%')
    expect(lines[0]).not.toContain(' 0%')
  })

  /**
   * 2026-12-11 真机：16:09Z 美国盘把 CPI / 初请 / EIA 写成「往后 8 小时待公布」，
   * 而它们最晚 16:05Z 就公布完了。Q3 现在只认 `scheduled-at` **晚于本次 asOf** 的日程；
   * 一条未来日程都没有时，一条日历读数都不给——否则它只能把过期的事写成待公布。
   */
  it('gives Q3 the calendar only when at least one release is still ahead', () => {
    const upcoming = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('event-name', '2026-12-06T06:00:00.000Z', '非农'),
        scheduleFact('2026-12-06T09:30:00.000Z', '2026-12-06T08:00:00.000Z'),
        scheduleFact('2026-12-06T01:30:00.000Z', '2026-12-06T00:00:00.000Z')
      ]
    }).find(slice => slice.id === 'expectation')!
    expect(upcoming.facts.map(f => f.metric)).toContain('scheduled-at')
    expect(upcoming.facts.map(f => f.value)).toContain('非农')

    // 全部已发布：一条都不给。
    const stale = sessionOpenSlicesOf({
      asOf: '2026-12-06T16:09:00.000Z',
      facts: [
        fact('event-name', '2026-12-06T13:30:00.000Z', 'CPI 月率'),
        scheduleFact('2026-12-06T13:30:00.000Z', '2026-12-06T13:00:00.000Z'),
        scheduleFact('2026-12-06T16:05:00.000Z', '2026-12-06T16:00:00.000Z')
      ]
    }).find(slice => slice.id === 'expectation')!
    expect(stale.facts).toEqual([])
  })
})

/**
 * 辰龙的发布解读七问切片（用户 2026-12-06 22:2x）：每问只带自己那一块，
 * 动作与芯片**不带新数据**。
 */
describe('发布解读七问的切片', () => {
  it('splits the release facts, the rate variables, the transmission and the pricing', () => {
    const slices = calendarEventSlicesOf({
      asOf: '2026-12-06T14:00:00.000Z',
      families: CALENDAR_QUESTION_FAMILIES,
      facts: [
        fact('event-name', '2026-12-06T14:00:00.000Z', 'CPI'),
        fact('actual', '2026-12-06T14:00:00.000Z', 3.3),
        fact('consensus', '2026-12-06T14:00:00.000Z', 3.2),
        fact('us-10y-real-yield', '2026-12-06T14:00:00.000Z', 1.92),
        fact('price-return-15m', '2026-12-06T14:00:00.000Z', -0.8),
        fact('policy-implied-probability', '2026-12-06T14:00:00.000Z', 42)
      ]
    })
    const byId = new Map(slices.map(slice => [slice.id, slice.facts.map(f => f.metric)]))
    expect(byId.get('event')).toEqual(['event-name', 'actual', 'consensus'])
    expect(byId.get('variables')).toEqual(['us-10y-real-yield'])
    expect(byId.get('transmission')).toEqual(['price-return-15m'])
    // 定价这一问要政策读数**和** 15 分钟反应：反应未走完那句话要有依据。
    expect(byId.get('pricing')).toEqual(['price-return-15m', 'policy-implied-probability'])
    // 情景 / 动作 / 芯片不取新数据（只用前文）。
    for (const id of ['scenarios', 'plan', 'chip'] as const) expect(byId.get(id)).toEqual([])
    expect(slices.map(slice => slice.id)).toEqual(['event', 'variables', 'transmission', 'pricing', 'scenarios', 'plan', 'chip'])
    // 带数据的三问必须**说出自己要哪一族**：切出 0 条时才能写成具名缺口，而不是空段落。
    for (const id of ['event', 'variables', 'transmission', 'pricing'] as const) {
      expect(slices.find(slice => slice.id === id)?.family?.zh, id).toBeTruthy()
    }
    for (const id of ['scenarios', 'plan', 'chip'] as const) {
      expect(slices.find(slice => slice.id === id)?.family, id).toBeUndefined()
    }
  })
})

describe('问级标的限制（subjects）', () => {
  const withSubject = (metric: string, subject: string, value: unknown) => ({ metric, value, unit: 'percent', observedAt: '2026-12-07T04:26:00.000Z', asOf: '2026-12-07T04:26:00.000Z', subject })

  it('keeps the tokenised index out of the price-confirmation question', () => {
    // 2026-12-07 真机：那一问的提示词里混进了 `QQQUSDT` 的 24 小时收益（`[e26]`），
    // 「价格有没有印证」于是拿一个指数去印证币价。
    const slices = profileSlicesOf({
      profile: fearGreedProfile,
      asOf: '2026-12-07T04:26:00.000Z',
      facts: [
        withSubject('price-return-24h', 'BTC', 6.22),
        withSubject('price-return-24h', 'ETH', 5.0),
        withSubject('price-return-24h', 'QQQUSDT', -0.28),
        withSubject('price-return-3d', 'BTC', -7.84),
        withSubject('price-return-3d', 'QQQUSDT', 1.1)
      ]
    })
    const divergence = slices.find(slice => slice.id === 'divergence')!
    expect(divergence.facts.map(f => (f as { subject?: string }).subject)).toEqual(['BTC', 'ETH', 'BTC'])
    expect(divergence.facts.map(f => (f as { subject?: string }).subject)).not.toContain('QQQUSDT')
  })

  it('does not filter when a question did not declare subjects (backwards compatible)', () => {
    // 子鼠那几问本来就要五条腿：没写 `subjects` 的档位行为一字不变。
    const slices = profileSlicesOf({
      profile: fearGreedProfile,
      asOf: '2026-12-07T04:26:00.000Z',
      facts: [withSubject('fear-greed-index', 'QQQUSDT', 30)]
    })
    // 虎的第一问是 `previous`（情绪在哪一档），它没有声明 subjects：读数原样进去。
    const previous = slices.find(slice => slice.id === 'previous')!
    expect(previous.facts).toHaveLength(1)
  })
})

/**
 * 「这场发布」不再逐条念日历（用户 2026-12-07）：83 条日历事实进来，这一问也只取这一场 + 至多两条摘要，
 * 条数有硬上限、不随日历行数增长。走**运行时那条路**（档位配置）与旧切片函数各断言一次。
 */
describe('这场发布只取这一场，且条数有上限', () => {
  const calendarFacts = Array.from({ length: 83 }, (_, index) => {
    const subject = `US.EVENT_${String(index).padStart(2, '0')}`
    const scheduledAt = `2026-12-07T${String(10 + (index % 10)).padStart(2, '0')}:00:00.000Z`
    return [
      { metric: 'event-name', value: `指标 ${index}`, unit: null, observedAt: scheduledAt, asOf: scheduledAt, subject },
      { metric: 'importance', value: index === 7 ? 'high' : 'low', unit: null, observedAt: scheduledAt, asOf: scheduledAt, subject },
      { metric: 'actual', value: index, unit: 'percent', observedAt: scheduledAt, asOf: scheduledAt, subject },
      { metric: 'consensus', value: index + 1, unit: 'percent', observedAt: scheduledAt, asOf: scheduledAt, subject }
    ]
  }).flat()

  it('the release question is bounded no matter how many calendar rows there are', () => {
    expect(calendarFacts.length).toBeGreaterThan(300)
    const viaProfile = profileSlicesOf({ profile: calendarEventProfile, facts: calendarFacts as never, asOf: '2026-12-07T23:00:00.000Z' })
      .find(slice => slice.id === 'event')!
    expect(viaProfile.facts.length).toBeLessThanOrEqual(CALENDAR_EVENT_FACT_CAP)
    // 主线是那场 high 的发布：名字与实际值都在里面。
    expect(viaProfile.facts.some(fact => fact.metric === 'event-name' && fact.value === '指标 7')).toBe(true)
    // 旧切片函数同样受限。
    const legacy = calendarEventSlicesOf({ facts: calendarFacts as never, asOf: '2026-12-07T23:00:00.000Z', families: CALENDAR_QUESTION_FAMILIES })
      .find(slice => slice.id === 'event')!
    expect(legacy.facts.length).toBeLessThanOrEqual(CALENDAR_EVENT_FACT_CAP)
    expect(calendarEventFactsOf(calendarFacts as never).length).toBeLessThanOrEqual(CALENDAR_EVENT_FACT_CAP)
  })
})

describe('题面里的时刻只说「读数截至」，不许被当成发布时刻', () => {
  /**
   * 2026-12-09 真机（盘口欧洲盘那期）：日历事实只有 event-name、没有 scheduled-at，
   * 题面每行却带「截至 07:00」，模型把读数时刻写成发布时刻，正文里出现了凭空的两个 UTC 时刻。
   * 判据：这一行必须明写「读数截至」；裸的「，截至」不许再出现。
   */
  it('labels the fact clock as the reading instant, not a schedule time', () => {
    const lines = renderSessionSliceLines({
      facts: [{
        metric: 'event-name', value: 'MBA 申请指数', unit: null, subject: 'MBA 申请指数',
        observedAt: '2026-12-09T07:00:00.000Z', asOf: '2026-12-09T08:00:00.000Z',
        sourceLabel: '日历', factId: 'f-1', evidenceRefId: 'e-1'
      } as never],
      evidenceHandleById: new Map([['e-1', 'e1']]),
      factHandleById: new Map(),
      metricName: () => '事件',
      clock: (iso: string) => iso.slice(11, 16)
    })
    const text = lines.join('\n')
    expect(text).toContain('读数截至 07:00')
    expect(text).not.toMatch(/，截至 07:00/u)
  })
})
