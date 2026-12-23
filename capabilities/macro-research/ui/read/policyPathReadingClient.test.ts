import { describe, expect, it } from 'vitest'

import { sanitizePolicyPathReadResult as sanitize } from '@capabilities/macro-research/ui'

const reading = (overrides: Record<string, unknown> = {}) => ({
  state: 'available',
  asOf: '2026-10-30T14:00:00.000Z',
  reading: {
    meetingDate: '2026-12-09', daysUntilMeeting: 39, hasProjectionMaterials: true,
    targetRange: { lowerPercent: 3.75, upperPercent: 4 },
    probability: { venue: 'polymarket', outcome: 'hike-25', value: 0.71, asOf: '2026-10-30T13:50:00.000Z' },
    staleness: 'live',
    ...overrides
  }
})

describe('policy path client sanitizer', () => {
  it('keeps a SEP whose current-year column is missing', () => {
    // A January reading still shows September's table; `medianCurrentYear` is genuinely optional and
    // requiring it dropped the whole projection path.
    const result = sanitize(reading({
      sep: { asOf: '2026-09-16', medianPath: { y2026: 4.1, longerRun: 3.2 }, sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20260916.htm' }
    }))
    expect(result.state).toBe('available')
    expect(result.state === 'available' ? result.reading.sep?.medianPath?.y2026 : undefined).toBe(4.1)
  })

  it('drops a probability whose bucket is not one the reading can name', () => {
    const result = sanitize(reading({ probability: { venue: 'polymarket', outcome: 'hike-75', value: 0.2 } }))
    expect(result.state === 'available' ? result.reading.probability : 'kept').toBeUndefined()
  })

  /**
   * **第二条曲线要能到界面**（用户 2026-12-10）：服务端给了下一场的盘口，解析这一层要是把它丢了，
   * 图上永远只有一条线。只有日期没有盘口的半块也不许上屏。
   */
  it('passes the following meeting through, and drops a half-filled one', () => {
    const series = [
      { at: '2026-11-25T12:00:00.000Z', values: { 'no-change': 0.6, 'hike-25': 0.38, 'hike-50-plus': 0.01, 'cut-25': 0.005, 'cut-50-plus': 0.005 } }
    ]
    const kept = sanitize(reading({
      followingMeeting: {
        meetingDate: '2027-01-27',
        meetingAt: '2027-01-27T19:00:00.000Z',
        probability: { venue: 'polymarket', outcome: 'hike-25', value: 0.38, asOf: '2026-11-25T12:00:00.000Z', series }
      }
    }))
    if (kept.state !== 'available') throw new Error('the reading itself must survive')
    expect(kept.reading.followingMeeting?.meetingDate).toBe('2027-01-27')
    expect(kept.reading.followingMeeting?.meetingAt).toBe('2027-01-27T19:00:00.000Z')
    expect(kept.reading.followingMeeting?.probability.series).toHaveLength(1)

    const halfFilled = sanitize(reading({ followingMeeting: { meetingDate: '2027-01-27' } }))
    if (halfFilled.state !== 'available') throw new Error('the reading itself must survive')
    expect(halfFilled.reading.followingMeeting).toBeUndefined()
  })

  /**
   * 本场会议的精确时刻也要到界面：利率数学期望的「本场会议 12-23 03:00」与利率路径的秒级倒计时
   * 都读它。服务端给了就原样带出，没给或不是串就不带（不拿日期补一个假时刻）。
   */
  it('keeps the current meeting instant when given, and omits it otherwise', () => {
    const kept = sanitize(reading({ meetingAt: '2026-12-09T19:00:00.000Z' }))
    if (kept.state !== 'available') throw new Error('the reading itself must survive')
    expect(kept.reading.meetingAt).toBe('2026-12-09T19:00:00.000Z')

    const absent = sanitize(reading())
    if (absent.state !== 'available') throw new Error('the reading itself must survive')
    expect(absent.reading).not.toHaveProperty('meetingAt')

    const invalid = sanitize(reading({ meetingAt: { at: '2026-12-09T19:00:00.000Z' } }))
    if (invalid.state !== 'available') throw new Error('the reading itself must survive')
    expect(invalid.reading).not.toHaveProperty('meetingAt')
  })

  it('keeps the settlement strip and the distribution it was priced from', () => {
    const result = sanitize(reading({
      phase: { kind: 'settlement', minutesSinceDecision: 42 },
      settlement: {
        decidedMeetingDate: '2026-12-09',
        actualOutcome: 'hike-25',
        priced: 0.38,
        pricedOutcome: 'no-change',
        pricedDistribution: { 'no-change': 0.59, 'hike-25': 0.38, 'hike-50-plus': 0.01, 'cut-25': 0.01, 'cut-50-plus': 0.01 },
        conclusion: { kind: 'relative', direction: 'hawkish', surprisePp: 62 }
      }
    }))
    expect(result.state === 'available' ? result.reading.settlement?.pricedDistribution?.['hike-25'] : undefined).toBe(0.38)
    expect(result.state === 'available' ? result.reading.phase.kind : undefined).toBe('settlement')
  })

  it('drops a settlement whose band is not one the reading can name', () => {
    const result = sanitize(reading({
      settlement: { decidedMeetingDate: '2026-12-09', actualOutcome: 'hike-75', conclusion: { kind: 'priced' } }
    }))
    expect(result.state === 'available' ? result.reading.settlement : 'kept').toBeUndefined()
  })

  it('keeps the named dissenters', () => {
    const result = sanitize(reading({
      lastDecision: { vote: { for: 10, against: 2 }, dissents: [{ name: 'Lisa D. Cook', preferred: 'raise' }], statementUrl: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm' }
    }))
    expect(result.state === 'available' ? result.reading.lastDecision?.dissents : undefined).toEqual([{ name: 'Lisa D. Cook', preferred: 'raise' }])
  })

  it('keeps only the series points whose instant and five buckets both survive', () => {
    const good = {
      at: '2026-10-30T01:00:00.000Z',
      values: { 'no-change': 0.28, 'hike-25': 0.71, 'hike-50-plus': 0, 'cut-25': 0.01, 'cut-50-plus': 0 }
    }
    const result = sanitize(reading({
      probability: {
        venue: 'polymarket', outcome: 'hike-25', value: 0.71, asOf: '2026-10-30T01:00:00.000Z',
        expectationChange24hBp: 0.4,
        series: [
          good,
          { at: 'not-a-time', values: good.values },
          { at: '2026-10-30T02:00:00.000Z', values: { 'hike-25': 0.71 } }
        ]
      }
    }))
    const probability = result.state === 'available' ? result.reading.probability : undefined
    expect(probability?.series).toEqual([good])
    expect(probability?.expectationChange24hBp).toBe(0.4)
  })

  it('omits the series entirely when nothing survives, so the drawer can say there is none', () => {
    const result = sanitize(reading({
      probability: { venue: 'polymarket', outcome: 'hike-25', value: 0.71, asOf: '2026-10-30T01:00:00.000Z', series: 'nope' }
    }))
    const probability = result.state === 'available' ? result.reading.probability : undefined
    expect(probability).toBeDefined()
    expect(probability).not.toHaveProperty('series')
  })
})
