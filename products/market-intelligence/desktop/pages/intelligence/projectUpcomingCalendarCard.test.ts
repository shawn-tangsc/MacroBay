import { describe, expect, it } from 'vitest'

import { projectUpcomingCalendarCard, type CalendarCardEvent } from './projectUpcomingCalendarCard'

/**
 * 「接下来要看的」现在的形状（用户 2026-12-02 定，覆盖 2026-11-19 那版）：
 *
 * - **「待发布」整段撤掉**：`upcoming` 恒为空，卡片不再画那一节；
 * - 只剩「**最新一天已公布的一级/二级指标**」：不再按「有没有变化」筛，那天发布了几条列几条；
 * - **只认今天与昨天**：最近一次公布若在前天或更早，不拿旧数据顶着，直接走空态；
 * - 三级、未分级、事件行（央行活动/金融事件）一律不列；
 * - 同一天内一级在二级前，同档按时刻升序。
 *
 * 2026-11 那批「待发布怎么选行」的用例（窗口、按小时整组取、短名单补位）随功能一起删了：
 * 它们断的行为已经不存在，留着只会让下一个人以为那一节还在。
 */
const asOf = '2026-12-02T06:00:00.000Z'

function released(day: string, tier: 1 | 2 | 3 | null, hour: string, overrides: Partial<CalendarCardEvent> = {}): CalendarCardEvent {
  return {
    eventKey: `e-${day}-${hour}-${String(tier)}`, titleKey: `tier-${String(tier)}`, tier,
    category: 'economic-indicator', lifecycleState: 'released',
    scheduledDate: day, scheduledAt: `${day}T${hour}:00:00.000Z`, detectedAt: `${day}T${hour}:30:00.000Z`,
    actual: { displayValue: '1.0' }, previous: { displayValue: '1.0' }, consensus: { displayValue: '1.0' },
    ...overrides
  }
}
const build = (events: readonly CalendarCardEvent[]) => projectUpcomingCalendarCard(events, asOf)

describe('只有最新一天已公布的一级/二级指标', () => {
  it('撤掉待发布整段：scheduled 的行一条都不进来', () => {
    const projection = build([
      released('2026-12-02', 1, '13'),
      { ...released('2026-12-05', 1, '13'), lifecycleState: 'scheduled', actual: null, scheduledDate: '2026-12-05' }
    ])
    expect(projection.upcoming).toEqual([])
    expect(projection.today).toHaveLength(1)
  })

  it('不再按「有变化」筛：值没动的一级/二级也都列出来', () => {
    const projection = build([
      released('2026-12-01', 1, '10'), released('2026-12-01', 1, '11'),
      released('2026-12-01', 2, '12'), released('2026-12-01', 2, '13'), released('2026-12-01', 2, '14')
    ])
    expect(projection.today).toHaveLength(5)
  })

  it('一级在二级前，同档按时刻升序', () => {
    const projection = build([
      released('2026-12-01', 2, '09'), released('2026-12-01', 1, '11'),
      released('2026-12-01', 2, '08'), released('2026-12-01', 1, '10')
    ])
    expect(projection.today.map((row) => row.at)).toEqual([
      '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z',
      '2026-12-01T08:00:00.000Z', '2026-12-01T09:00:00.000Z'
    ])
  })

  it('三级与未分级都不列', () => {
    const projection = build([
      released('2026-12-01', 1, '10'), released('2026-12-01', 3, '11'), released('2026-12-01', null, '12')
    ])
    expect(projection.today).toHaveLength(1)
  })

  it('事件行（央行活动/金融事件）不列：这块只讲一二级指标', () => {
    const projection = build([released('2026-12-01', 1, '10'),
      released('2026-12-01', null, '11', { category: 'central-bank-activity', importance: 'high' })])
    expect(projection.today).toHaveLength(1)
  })
})

describe('只认今天与昨天', () => {
  it('今天有就不带昨天', () => {
    const projection = build([released('2026-12-02', 1, '10'), released('2026-12-01', 1, '11')])
    expect(projection.today.map((row) => row.date)).toEqual(['2026-12-02'])
  })

  it('今天没有就看昨天，前天的不出现', () => {
    const projection = build([
      released('2026-12-01', 1, '10'), released('2026-12-01', 2, '11'),
      released('2026-11-30', 1, '12'), released('2026-11-30', 2, '13')
    ])
    expect(projection.today.map((row) => row.date)).toEqual(['2026-12-01', '2026-12-01'])
  })

  it('只有更早的数据时走空态，不拿旧数据顶上', () => {
    // 11-30 离 12-02 是前两天：旧窗口（3 天）会把它算「最近」，新规则不许——正是这条在守。
    const projection = build([released('2026-11-30', 1, '10'), released('2026-11-30', 2, '11')])
    expect(projection.today).toEqual([])
    expect(projection.state).toBe('empty')
  })

  it('一条事件都没有：空态', () => {
    expect(build([]).state).toBe('empty')
  })
})

describe('行上那几件事仍然对', () => {
  it('预期差按契约判，缺预期时说「不可比」而不是编一个方向', () => {
    const projection = build([released('2026-12-01', 1, '10',
      { actual: { displayValue: '3.7' }, consensus: null, previous: { displayValue: '3.5' } })])
    expect(projection.today[0]?.surprise.direction).toBe('consensus-unavailable')
  })

  it('过了时刻还没值的经济指标标成「等数据」，发布会值的那些不标', () => {
    const waiting = released('2026-12-01', 1, '05', { actual: null })
    const withValue = released('2026-12-01', 1, '06')
    const projection = build([waiting, withValue])
    expect(projection.today.find((row) => row.eventKey === waiting.eventKey)?.awaitingData).toBe(true)
    expect(projection.today.find((row) => row.eventKey === withValue.eventKey)?.awaitingData).toBe(false)
  })
})