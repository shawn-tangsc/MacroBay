import { describe, expect, it } from 'vitest'

import { isMarketCalendarPage } from './marketCalendarQueryContracts'
import { marketCalendarPageShapeProblem } from './marketCalendarPageShape'

/**
 * **形状失败要点名是哪一条**（Chief 2026-12-10）。
 *
 * 2026-12-09 18:52 那场回落（8 分钟 6117 条）只说「mismatch=shape」，没说哪一条——于是下一次复现
 * 还得靠猜。这条用例把判据与诊断**双向钉住**：合法的页诊断必须是 `undefined`；每一种被破坏的形状
 * 必须给出它自己的名字。红证：把诊断里对应的那一条判断删掉 → 名字落到别的项（或 undefined）。
 */
const query = { month: '2026-12', locale: 'zh' as const, asOf: '2026-12-09T12:00:00.000Z' }

const event = {
  eventKey: '00000000-0000-4000-8000-000000000001', title: 'CPI 年率', countryCode: 'US',
  eventType: 'economic-indicator' as const, scheduledAt: '2026-12-10T13:30:00.000Z',
  consensus: null, providerPrevious: null, providerActual: null,
  source: 'Narwhal' as const, sourceObservedAt: '2026-12-09T11:00:00.000Z', coverage: 'observed-unverified' as const
}
const sources = [
  { eventType: 'economic-indicator', status: 'success', sourceObservedAt: '2026-12-09T11:00:00.000Z' },
  { eventType: 'financial-event', status: 'success', sourceObservedAt: '2026-12-09T11:00:00.000Z' },
  { eventType: 'central-bank-activity', status: 'success', sourceObservedAt: '2026-12-09T11:00:00.000Z' }
]
/** 每次给一份**深一层的副本**：用例会就地破坏页面，共用同一个事件对象会让破坏串到下一条。 */
const validPage = (): Record<string, unknown> => ({
  state: 'available', month: '2026-12', locale: 'zh', asOf: query.asOf,
  events: [{ ...event }], sources: sources.map((entry) => ({ ...entry })),
  dataStartDate: '2026-12-01'
})

describe('月页形状诊断：合法的页没有名字，每一种破坏都有自己的名字', () => {
  it('合法的页：诊断 undefined，校验通过', () => {
    const page = validPage()
    expect(isMarketCalendarPage(page, query)).toBe(true)
    expect(marketCalendarPageShapeProblem(page, query)).toBeUndefined()
  })

  it('逐条破坏 → 各自的名字（且校验本身也判非法）', () => {
    const cases: readonly (readonly [string, (page: Record<string, unknown>) => void, string])[] = [
      ['state 不对', (page) => { page.state = 'loading' }, 'state'],
      ['多了一个白名单外的字段', (page) => { page.extra = 1 }, 'page-fields'],
      ['月份对不上', (page) => { page.month = '2026-11' }, 'month'],
      ['语言码对不上', (page) => { page.locale = 'en' }, 'locale'],
      ['events 不是数组', (page) => { page.events = {} }, 'events-array'],
      ['事件形状坏了', (page) => { (page.events as Record<string, unknown>[])[0]!.title = '' }, 'event-shape'],
      ['事件在快照之后才被观测到', (page) => {
        (page.events as Record<string, unknown>[])[0]!.sourceObservedAt = '2026-12-09T13:00:00.000Z'
      }, 'event-source-observed-after-asOf'],
      ['事件的时刻不在查询月里', (page) => {
        (page.events as Record<string, unknown>[])[0]!.scheduledAt = '2027-01-02T00:00:00.000Z'
      }, 'event-month-prefix'],
      ['来源只给两条', (page) => { page.sources = sources.slice(0, 2) }, 'sources-length'],
      ['来源顺序与三类对不上', (page) => {
        page.sources = [sources[1], sources[0], sources[2]]
      }, 'sources-kind'],
      ['来源在快照之后才被读到', (page) => {
        (page.sources as Record<string, unknown>[])[0]!.sourceObservedAt = '2026-12-09T15:00:00.000Z'
      }, 'sources-observed-after-asOf'],
      ['游标不合形状', (page) => { page.nextCursor = 'not a cursor' }, 'next-cursor'],
      ['休市标记越界（不在查询月）', (page) => {
        page.dayNotesState = 'available'
        page.dayNotes = [{ day: '2027-01-01', closed: { exchange: 'XNYS' } }]
      }, 'day-notes'],
      ['期权规模缺合计', (page) => {
        page.optionsExpiry = [{ day: '2026-12-30', state: 'available', snapshotAt: '2026-12-09T00:00:00.000Z',
          btc: { notionalUsd: 1 }, eth: { notionalUsd: 2 }, significance: 'not-important' }]
      }, 'options-expiry']
    ]
    for (const [label, breakIt, expected] of cases) {
      const page = validPage()
      breakIt(page)
      expect({ label, problem: marketCalendarPageShapeProblem(page, query) }).toEqual({ label, problem: expected })
      // 诊断不改校验：这些页在出口校验里照样非法。
      expect({ label, valid: isMarketCalendarPage(page, query) }).toEqual({ label, valid: false })
    }
  })

  it('诊断与校验同向：合法的都 undefined，非法的都给名字（随机跑一批）', () => {
    const mutations: ((page: Record<string, unknown>) => void)[] = [
      () => undefined, (page) => { page.month = '2026-11' }, (page) => { page.events = [] },
      (page) => { page.sources = [] }, (page) => { page.dataStartDate = '12-01' },
      (page) => { (page.events as Record<string, unknown>[])[0]!.coverage = 'nope' },
      (page) => { page.dayNotesState = 'weird' }
    ]
    for (const mutate of mutations) {
      const page = validPage()
      mutate(page)
      const valid = isMarketCalendarPage(page, query)
      const problem = marketCalendarPageShapeProblem(page, query)
      expect(`${String(valid)}|${String(problem === undefined)}`).toBe(valid ? 'true|true' : 'false|false')
    }
  })
})
