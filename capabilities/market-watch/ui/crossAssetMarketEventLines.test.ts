import { describe, expect, it } from 'vitest'
import { crossAssetMarketEventLinePolicy, crossAssetMarketEventSources, fomcDecisionDatesOf, officialEventKeysInWindow } from '@capabilities/market-watch/ui'

/**
 * 0xRouter 市场路线进竖线（设计 140 §3.2）。
 *
 * 图的竖线原先只读官方路线（CPI/非农/PCE/GDP/FOMC 九个 family），所以像 10-15 那三条
 * 高重要性发布（初请、零售销售、PPI）——日历页面和卡片都看得见——图上一条都没有。
 * 市场路线接上后只画**数据发布**：讲话、会议、报告解释不了曲线的台阶，
 * 而且它们会把图糊成栅栏（读者 §7.2 定的是纯 high，这里再收一层）。
 */
const policy = crossAssetMarketEventLinePolicy

/** 一条 0xRouter 观测，形状取自 `MarketCalendarEvent`（这里只列这个模块读的字段）。 */
const event = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  eventKey: 'a1b2c3d4-0000-4000-8000-000000000001', title: '9月零售销售(月率)', countryCode: 'US',
  eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-10-15T12:30:00.000Z', ...overrides
})
const sources = (events: readonly unknown[], officialEventKeys: readonly string[] = []) => crossAssetMarketEventSources(events, officialEventKeys)

/**
 * FOMC 的身份只按「类别 + 日期」认（Chief 2026-11-21）：官方事件键里就带着决议日，
 * 从里面取，不另外维护一份日期表，也不读 title 措辞。
 */
it('官方决议日从官方事件键里取，只认 US.FOMC.YYYY-MM-DD', () => {
  expect(fomcDecisionDatesOf(['US.FOMC.2026-12-09', 'US.CPI.2026-11-10', 'US.FOMC.2027-01-27']))
    .toEqual(['2026-12-09', '2027-01-27'])
  expect(fomcDecisionDatesOf([])).toEqual([])
})

describe('the market route as chart lines', () => {
  it('lets the monthly options expiry through the release filters, and nothing else in that family', () => {
    // 期权到期是规则生成的一次月度结算（GLB / financial-event / 没有重要性）。用户 2026-11-27 要求它在图上
    // 看得到，所以这一条走 `kind: 'expiry'`，不借数据发布那三道过滤器。
    const [expiry] = sources([event({
      eventKey: 'evt.options-expiry:2026-11-27', title: '期权月度到期', countryCode: 'GLB',
      eventType: 'financial-event', importance: undefined, eventNameKey: 'evt.options-expiry',
      scheduledAt: '2026-11-27T08:00:00.000Z'
    })])
    expect(expiry).toMatchObject({
      kind: 'expiry', title: '期权月度到期', countryCode: 'GLB', importance: 'unrated',
      eventType: 'financial-event', atMs: Date.parse('2026-11-27T08:00:00.000Z')
    })
    // 同一个家族里别的条目（央行讲话、会议）照旧不画。
    expect(sources([event({ eventType: 'financial-event', countryCode: 'GLB', importance: 'high' })])).toHaveLength(0)
    // 官方那份已经在窗口里时按身份去重：同一件事只留官方那条线。
    expect(sources([event({
      eventKey: 'evt.options-expiry:2026-11-27', title: '期权月度到期', countryCode: 'GLB',
      eventType: 'financial-event', eventNameKey: 'evt.options-expiry',
      officialLink: { officialEventKey: 'GLB.OPTIONS_EXPIRY.2026-11-27' }
    })], ['GLB.OPTIONS_EXPIRY.2026-11-27'])).toHaveLength(0)
  })

  it('keeps a high-importance US data release, named by the provider and dashed while it is still ahead', () => {
    const [line] = sources([event()])
    expect(line).toMatchObject({
      titleKey: 'a1b2c3d4-0000-4000-8000-000000000001', title: '9月零售销售(月率)', countryCode: 'US',
      importance: 'high', eventType: 'economic-indicator', lifecycleState: 'scheduled', source: 'market',
      atMs: Date.parse('2026-10-15T12:30:00.000Z')
    })
  })

  it('draws it solid once the provider has published a value', () => {
    expect(sources([event({ providerActual: { displayValue: '0.8%' } })])[0]?.lifecycleState).toBe('released')
  })

  it('refuses a speech, a summit or a report, however important the provider rates it', () => {
    // The three kinds the calendar page groups separately: only 经济指标 explains a step in the curves.
    expect(policy.eventType).toBe('economic-indicator')
    expect(sources([
      event({ eventType: 'central-bank-activity', title: '美联储理事鲍曼参加一场炉边谈话' }),
      event({ eventType: 'financial-event', title: '20国集团(G20)财长和央行行长会议' })
    ])).toEqual([])
  })

  it('refuses the rest of the world\'s calendar and everything below high importance', () => {
    // The official route this chart already draws is US-only (`countryCode === 'US'` in its own
    // contract), so one chart never mixes two calendars. A UK CPI cannot explain a US-hours move.
    expect(policy.countryCode).toBe('US')
    expect(sources([
      event({ countryCode: 'GB', title: '英国 8月工业产出(年率)' }),
      event({ countryCode: null, title: '8月制造业装船(月率)' }),
      event({ importance: 'medium', title: '10月费城联储制造业指数' }),
      event({ importance: 'low', title: '8月制造业库存(月率)' })
    ])).toEqual([])
  })

  it('drops the provider report of an event the official route is already drawing', () => {
    // Both routes carry the CPI; the official row is the one the calendar page names, and drawing the
    // provider's copy too would put two names on one release.
    const linked = event({
      eventKey: 'ffffffff-0000-4000-8000-000000000002', title: '9月未季调消费者物价指数(年率)',
      officialLink: { officialEventKey: 'US.CPI.RELEASE.2026-M09' }
    })
    expect(sources([linked], ['US.CPI.RELEASE.2026-M09'])).toEqual([])
    // …and keeps it when the official route has not collected that release, so nothing is lost.
    expect(sources([linked])[0]).toMatchObject({ title: '9月未季调消费者物价指数(年率)', source: 'market' })
  })

  it('ignores an entry with no usable instant or no title', () => {
    expect(sources([event({ scheduledAt: 'not-an-instant' }), event({ title: '' }), event({ title: undefined })])).toEqual([])
    expect(sources([null, 'x', 42])).toEqual([])
  })

  it('carries the official key as the identity when the title names a registered release', () => {
    // 命名映射（设计 145 §8 B）：provider 的措辞命中了就会认成官方那条发布，图上两条并成一条。
    const [cpi] = sources([event({ eventKey: 'ffffffff-0000-4000-8000-000000000003', title: '9月未季调消费者物价指数(年率)' })])
    expect(cpi?.titleKey).toBe('cpi')
    // 名字仍是 provider 自己的：这一条单独出现时两个渲染面都用它（设计 145 §8 D 的长尾规则）。
    expect(cpi?.title).toBe('9月未季调消费者物价指数(年率)')
    // 长尾发布没有官方身份，带的仍是自己的事件键——它不成身份，图上退回按措辞去重。
    const [retail] = sources([event()])
    expect(retail?.titleKey).toBe('a1b2c3d4-0000-4000-8000-000000000001')
  })
})

it('only counts official rows that will actually be drawn as "the official route already has it"', () => {
  // 评审 ⑤：此前用整月的官方键去去重，窗口外的官方行也会把 provider 的副本吞掉——那条发布在图上
  // 整个消失。判据是"这条官方行在不在窗口里"，而窗口用的是画线时的同一个 atMs。
  const events = [
    { eventKey: 'in-window', atMs: 1_000 },
    { eventKey: 'before-window', atMs: 10 },
    { eventKey: 'after-window', atMs: 9_000 }
  ]
  expect(officialEventKeysInWindow(events, 500, 2_000)).toEqual(['in-window'])
})

/**
 * 只有日期的事件不许画在时间轴上（2026-12-10 用户报「核心 CPI 年率落在 11:00」）。
 *
 * 真库那两行的形状：BLS 官方只给日期（`scheduled_at = ''`、`time_precision = 'date'`），
 * 0xrouter 那条才是 13:30Z。上游把「只有日期」表现成 `<日期>T00:00:00.000Z` —— 一个
 * **有限但错**的时刻，所以「NaN 才拒」的闸拦不住它，它被画在当天零点、又因为没发布而是虚线。
 */
describe('只有日期的事件（date-only）', () => {
  it('不画：它没有时刻，落在时间轴上的任何位置都是编的', () => {
    const [only] = [sources([event({ scheduledAt: '2026-12-10T00:00:00.000Z', timePrecision: 'date' })])]
    expect(only).toEqual([])
  })

  it('同一天另一条有真实时刻的照常画（拒的是「没有时刻」这件事，不是这一天）', () => {
    const drawn = sources([event({ scheduledAt: '2026-12-10T13:30:00.000Z', timePrecision: 'minute' })])
    expect(drawn).toHaveLength(1)
    expect(drawn[0]?.atMs).toBe(Date.parse('2026-12-10T13:30:00.000Z'))
  })

  it('没带 timePrecision 的老数据仍按时刻处理（不误伤）', () => {
    expect(sources([event()])).toHaveLength(1)
  })
})
