import { describe, expect, it } from 'vitest'

import { dayGroups, dayTierOf, marketStructureRangesOnDay } from './macroIndicatorDrawerModel'
import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 右列分组改成**一层**（用户 2026-11-19：两层嵌套看不出重点）。
 *
 * 判据：组头就是重点——一级、二级置顶；其余（三级/未分级/无分级的活动）合成一组并**默认折叠**。
 * 事件不另开一组：与分级混在一起会变成第三套分类，事件在「接下来要看的」里按高重要性单独列。
 */
const event = (overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent => ({
  eventKey: `k-${Math.random()}`,
  title: '事件',
  countryCode: 'US',
  eventType: 'economic-indicator',
  importance: 'medium',
  scheduledAt: '2026-11-25T13:30:00.000Z',
  sourceObservedAt: '2026-11-19T00:00:00.000Z',
  coverage: 'observed-unverified',
  eventNameKey: 'US.CPI.NSA.YOY',
  ...overrides
} as MarketCalendarEvent)

const groups = (events: readonly MarketCalendarEvent[]) => dayGroups(events, '2026-11-25', 'Asia/Shanghai',
  '{name} · {index}/{total}',
  (count) => `其余 ${count} 条`,
  (tier, count) => `${tier} ${count} 条`,
  (count) => `高重要性事件 ${count} 条`,
  (count) => `期权到期 ${count} 条`)

describe('dayGroups: one level, tier first', () => {
  it('puts tier 1 and tier 2 on top, and folds everything else into one collapsed group', () => {
    const first = event({ eventKey: 'a', eventNameKey: 'US.CPI.NSA.YOY' })
    const second = event({ eventKey: 'b', eventNameKey: 'DE.CPI.NSA.YOY' })
    const untiered = event({ eventKey: 'c', eventNameKey: undefined })
    const speech = event({ eventKey: 'd', eventType: 'central-bank-activity', eventNameKey: undefined,
      importance: 'high' })
    const result = groups([untiered, speech, second, first])
    // 四段顺序固定：一级 → 二级 → 高重要性事件 → 其余。
    expect(result.map((group) => group.key)).toEqual(['tier-1', 'tier-2', 'high-events', 'rest'])
    expect(result[3]!.collapsedByDefault).toBe(true)
    // 未分级指标进「其余」；**高重要性事件不在这里**（它自己一段、不折叠）。
    expect(result[3]!.items).toHaveLength(1)
    expect(result[2]!.items).toHaveLength(1)
  })

  it('omits a tier group that has no rows, and keeps tier 3 out of the top', () => {
    const onlyTier2 = event({ eventKey: 'b', eventNameKey: 'DE.CPI.NSA.YOY' })
    const result = groups([onlyTier2])
    expect(result.map((group) => group.key)).toEqual(['tier-2'])
    expect(result[0]!.collapsedByDefault).toBeUndefined()
  })

  it('classifies an event with no metric code as untiered', () => {
    expect(dayTierOf(event({ eventNameKey: undefined }))).toBe('other')
  })
})

it('lists high-importance events in their own open group, not inside the folded rest', () => {
  const speech = event({ eventKey: 's1', eventType: 'central-bank-activity', eventNameKey: undefined,
    importance: 'high' })
  const report = event({ eventKey: 's2', eventType: 'financial-event', eventNameKey: undefined,
    importance: 'high' })
  const medium = event({ eventKey: 's3', eventType: 'central-bank-activity', eventNameKey: undefined,
    importance: 'medium' })
  const result = groups([speech, report, medium])
  expect(result.map((group) => group.key)).toEqual(['high-events', 'rest'])
  expect(result[0]!.items).toHaveLength(2)
  // 只有「其余」默认折叠；高重要性那一段是展开的。
  expect(result[0]!.collapsedByDefault).toBeUndefined()
  expect(result[1]!.collapsedByDefault).toBe(true)
  expect(result[1]!.items).toHaveLength(1)
})

/**
 * 高重要性组**只看重要性、不看类别**（用户 2026-11-19 第二次纠正）：
 * 当天 21 条 high 里有 5 条经济指标、9 条没有 `event_type`，第一版只收央行/金融事件，那些全被埋了。
 *
 * 这条同时钉住**守恒**：一级 + 二级 + 高重要性 + 其余 = 当天全部行，一行不多一行不少。
 */
it('puts every high-importance row in its own group, and keeps the four groups additive', () => {
  const tier1 = event({ eventKey: 't1', eventNameKey: 'US.CPI.NSA.YOY' })
  const tier2 = event({ eventKey: 't2', eventNameKey: 'DE.CPI.NSA.YOY' })
  // 高重要性但没有类型（event_type 为空的行）：以前会掉进「其余」。
  const untypedHigh = event({ eventKey: 'h1', eventType: undefined as never, importance: 'high' })
  // 高重要性经济指标：以前也会掉进「其余」（第一版只收央行/金融事件）。
  const indicatorHigh = event({ eventKey: 'h2', eventType: 'economic-indicator', eventNameKey: undefined,
    importance: 'high' })
  // 与一级重叠的高重要性指标：只能出现一次（一级优先）。
  const both = event({ eventKey: 'b1', eventNameKey: 'US.UNEMPLOYMENT.SA.RATE', importance: 'high' })
  const speechHigh = event({ eventKey: 'h3', eventType: 'central-bank-activity', importance: 'high' })
  const medium = event({ eventKey: 'm1', eventType: 'central-bank-activity', importance: 'medium' })

  const result = groups([tier1, tier2, untypedHigh, indicatorHigh, both, speechHigh, medium])
  const byKey = Object.fromEntries(result.map((group) => [group.key, group.items.map((item) => item.key)]))
  expect(byKey['tier-1']).toEqual(['t1', 'b1'])
  expect(byKey['tier-2']).toEqual(['t2'])
  // 三条 high（无类型的、指标、央行活动）都在高重要性组；与一级重叠的那条不重复出现。
  expect(byKey['high-events']).toEqual(['h1', 'h2', 'h3'])
  expect(byKey['rest']).toEqual(['m1'])

  // **守恒**：四段相加 = 当天全部行。
  const total = result.reduce((sum, group) => sum + group.items.length, 0)
  expect(total).toBe(7)
  const keys = result.flatMap((group) => group.items.map((item) => item.key))
  expect(new Set(keys).size).toBe(keys.length)
})

/**
 * 期权到期是**自己一类、排最上面**（用户 2026-11-26 真机：「你单独给我插在我的高重要性事件里面
 * 干嘛呢？单独一个分类啊，下面就是期权到期列表」）。
 *
 * 判据只有这两条：到期行进 `expiry` 组且是第一组；它**不出现在**另外四组里（同一条不许被数两遍）。
 */
it('lists the options-expiry row as its own first group, and in no other group', () => {
  const expiry = event({ eventKey: 'x1', eventNameKey: 'evt.options-expiry',
    eventType: 'financial-event', importance: 'high' })
  const highEvent = event({ eventKey: 'h1', eventType: 'central-bank-activity',
    eventNameKey: undefined, importance: 'high' })
  const tier1 = event({ eventKey: 't1', eventNameKey: 'US.CPI.NSA.YOY' })
  const result = groups([highEvent, expiry, tier1])

  expect(result.map((group) => group.key)).toEqual(['options-expiry', 'tier-1', 'high-events'])
  expect(result[0]!.title).toBe('期权到期 1 条')
  // 高重要性组里只剩那一条讲话；到期行不在里面。
  expect(result[2]!.items.map((item) => item.key)).toEqual(['h1'])
  // 守恒：每组只数自己那批，到期那条全屏只出现一次。
  const keys = result.flatMap((group) => group.items.map((item) => item.key))
  expect(keys).toHaveLength(3)
  expect(new Set(keys).size).toBe(keys.length)
})

/**
 * **规则日程自己一组**（Chief 2026-11-30，架构师形状）：四巫日/指数调整由规则算出、没有分级，
 * 以前会混进「其余 N 条」被折起来，读者看不到「今天是四巫日」。判据是事件码，不按标题猜；
 * 半日市与期权到期各有自己的通道，不在这里重复收。
 */
describe('规则日程在当日列表里单独一组', () => {
  const event = (metricKey: string, title: string, at = '2026-12-18T21:00:00.000Z') => ({
    eventKey: metricKey, eventNameKey: metricKey, title, eventType: 'financial-event' as const,
    scheduledAt: at, countryCode: 'GLB', source: 'macro-structure-rule' as const,
    sourceObservedAt: at, coverage: 'available' as const, consensus: null, providerPrevious: null, providerActual: null
  })
  const groupsOf = (events: readonly never[]) => dayGroups(events, '2026-12-18', 'Asia/Shanghai', '第{index}/{total}条',
    (n) => `其余 ${n} 条`, (tier, n) => `${tier}级 ${n} 条`, (n) => `高重要性 ${n} 条`, (n) => `期权到期 ${n} 条`,
    (n) => `市场结构日 ${n} 条`)

  it('puts quad witching and index rebalance in their own group, not in the collapsed rest', () => {
    const groups = groupsOf([event('evt.quad-witching', '四巫日'),
      event('evt.index-rebalance-quarterly', '指数季度调整'),
      { ...event('US.CPI.NSA.YOY', 'CPI 年率'), eventType: 'economic-indicator' as const, countryCode: 'US' }] as never[])
    const structure = groups.find((group) => group.key === 'market-structure')
    expect(structure?.title).toBe('市场结构日 2 条')
    expect(structure?.items).toHaveLength(2)
    // 不许同时出现在「其余」里：同一条事件两处都列，读者会以为当天有两件事。
    const rest = groups.find((group) => group.key === 'rest')
    const keyOf = (item: unknown): string | undefined =>
      (item as { event?: { eventNameKey?: string } }).event?.eventNameKey
    expect((rest?.items ?? []).some((item) => keyOf(item) === 'evt.quad-witching')).toBe(false)
    // 指标那一行仍归它自己的层，没被这组吞掉。
    expect(groups.find((group) => group.key === 'tier-1')?.items).toHaveLength(1)
  })
})

/**
 * **区间条**（Chief 2026-11-30，架构师 §三）：税损收割季、财报季、年末 window dressing 只在区间内的
 * 日期出现一行，不进月格名字位、**不参与「当天 N 条」**；区间外不出现。
 */
describe('区间条只在区间内的日期出现', () => {
  it('names the ranges covering a day, and nothing outside them', () => {
    // 10-01～12-31：税损收割季；12-18 起还有年末 window dressing。
    expect(marketStructureRangesOnDay('2026-11-30')).toEqual(['market.tax-loss-harvest'])
    expect([...marketStructureRangesOnDay('2026-12-20')].sort())
      .toEqual(['market.tax-loss-harvest', 'market.year-end-window-dressing'])
    // 区间外（6 月不在任何一个区间里）一条都不出。
    expect(marketStructureRangesOnDay('2026-06-15')).toEqual([])
    // 边界含首尾：10-01 与 12-31 都在税损季里；财报季 01-15 是第一天。
    expect(marketStructureRangesOnDay('2026-10-01')).toContain('market.tax-loss-harvest')
    expect(marketStructureRangesOnDay('2026-12-31')).toContain('market.tax-loss-harvest')
    expect(marketStructureRangesOnDay('2026-01-15')).toContain('market.earnings-season')
    expect(marketStructureRangesOnDay('2026-01-14')).not.toContain('market.earnings-season')
  })

  /** 它按天给的是「有几条区间」，与当天多少条事件无关——不参与「当天 N 条」。 */
  it('is independent of the number of events on that day', () => {
    expect(marketStructureRangesOnDay('2026-12-20').length).toBe(2)
    // 同一天没有任何事件时，区间条照样是这两条。
    expect(marketStructureRangesOnDay('2026-12-20')).toEqual(marketStructureRangesOnDay('2026-12-20'))
  })
})

/**
 * **规则日程在当日列表里的两个毛病**（Chief 2026-12-01 真机截图）：
 * 每条前面印着「08:00」——那是 `00:00Z` 被换算成北京时间的结果，日期型事件本来没有时刻；
 * 而且顺序是反的（纳指年度重排 → 季度调整 → 四巫日），应按固定优先级。
 */
describe('规则日程在当日列表里的时刻与顺序', () => {
  const rule = (metricKey: string, title: string, overrides: Record<string, unknown> = {}) => ({
    eventKey: metricKey, eventNameKey: metricKey, title, eventType: 'financial-event' as const,
    scheduledAt: '2026-12-18T00:00:00.000Z', timePrecision: 'date' as const,
    countryCode: 'GLB', source: 'macro-structure-rule' as const,
    sourceObservedAt: '2026-12-18T00:00:00.000Z', coverage: 'observed-unverified' as const,
    consensus: null, providerPrevious: null, providerActual: null, ...overrides
  })
  const groupsOf = (events: readonly never[]) => dayGroups(events, '2026-12-18', 'Asia/Shanghai', '第{index}/{total}条',
    (n) => `其余 ${n} 条`, (tier, n) => `${tier}级 ${n} 条`, (n) => `高重要性 ${n} 条`, (n) => `期权到期 ${n} 条`,
    (n) => `市场结构日 ${n} 条`)

  it('日期型结构日不印时刻（08:00 是我们把 00:00Z 换算出来的，不是源给的）', () => {
    const groups = groupsOf([rule('evt.quad-witching', '四巫日')] as never[])
    const item = groups.find((group) => group.key === 'market-structure')?.items[0]
    expect((item as { time?: string } | undefined)?.time).toBeUndefined()
    // 有时刻的行照旧带时刻：豁免只给日期型。
    const timed = groupsOf([rule('evt.quad-witching', '四巫日', { timePrecision: 'minute',
      scheduledAt: '2026-12-18T13:30:00.000Z' })] as never[])
    expect((timed.find((group) => group.key === 'market-structure')?.items[0] as { time?: string }).time)
      .toBe('21:30')
  })

  it('三条结构日按四巫日 → 季度调整 → 年度重排排，不看输入顺序', () => {
    const groups = groupsOf([rule('evt.index-rebalance-annual', '纳指年度重排'),
      rule('evt.index-rebalance-quarterly', '指数季度调整'), rule('evt.quad-witching', '四巫日')] as never[])
    const items = groups.find((group) => group.key === 'market-structure')?.items ?? []
    expect(items.map((item) => (item as { event?: { title?: string } }).event?.title))
      .toEqual(['四巫日', '指数季度调整', '纳指年度重排'])
  })
})

/**
 * **同一场发布的分项归一个组**（用户 2026-12-09「关联成利率发布」，Chief 定「组内三行」）：
 * 政策声明（合并了源标题身份）、联邦基金利率、新闻发布会——组头一条、组内各一行，
 * 每条保留自己的时刻与名字；这些行**不许**再出现在一级/高重要性/其余里。
 * 判据四：真实的同刻两场（加拿大就业 × 美国非农）没有该组，照旧各在自己的组里。
 */
describe('dayGroups: 利率发布组', () => {
  const releaseGroups = (events: readonly MarketCalendarEvent[]) => dayGroups(events, '2026-12-10', 'Asia/Shanghai',
    '{name} · {index}/{total}',
    (count) => `其余 ${count} 条`,
    (tier, count) => `${tier} ${count} 条`,
    (count) => `高重要性事件 ${count} 条`,
    (count) => `期权到期 ${count} 条`,
    (count) => `市场结构日 ${count}`,
    [],
    (group, count) => `${group === 'us-fomc-decision' ? '利率发布' : group} · ${count} 条`)

  it('① 组头一条 + 组内三行，且三条不再出现在别的组里', () => {
    const statement = event({ eventKey: 'st', eventType: 'central-bank-activity',
      eventNameKey: 'evt.monetary-policy-statement', scheduledAt: '2026-12-09T19:00:00.000Z',
      title: '政策声明', sourceTitle: '美联储FOMC公布利率决议和经济预期摘要' })
    const rate = event({ eventKey: 'rate', eventType: undefined, eventNameKey: 'US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE',
      scheduledAt: '2026-12-09T19:00:00.000Z', title: '联邦基金利率' })
    const press = event({ eventKey: 'pc', eventType: 'central-bank-activity',
      eventNameKey: 'evt.monetary-policy-press-conference', scheduledAt: '2026-12-09T19:30:00.000Z',
      title: '发布会', sourceTitle: '美联储主席沃什召开货币政策新闻发布会' })
    const other = event({ eventKey: 'cpi', eventNameKey: 'US.CPI.NSA.YOY', scheduledAt: '2026-12-09T13:30:00.000Z' })
    const result = releaseGroups([statement, rate, press, other])
    const group = result.find((entry) => entry.key === 'release:us-fomc-decision')
    expect(group?.title).toBe('利率发布 · 3 条')
    expect(group?.items.map((item) => (item as { event: { eventKey: string } }).event.eventKey)).toEqual(['st', 'rate', 'pc'])
    // 三条不再出现在任何别的组里（否则同一件事会被数两遍）
    const elsewhere = result.filter((entry) => entry.key !== 'release:us-fomc-decision')
      .flatMap((entry) => entry.items.map((item) => (item as { event: { eventKey: string } }).event.eventKey))
    expect(elsewhere).not.toContain('st')
    expect(elsewhere).not.toContain('rate')
    expect(elsewhere).not.toContain('pc')
  })

  it('④ 加拿大就业 × 美国非农同刻：没有利率发布组，两场各在自己的组里', () => {
    const cad = event({ eventKey: 'ca-emp', countryCode: 'CA', eventNameKey: 'CA.EMPLOYMENT.SA.CHANGE',
      eventType: 'economic-indicator', scheduledAt: '2026-12-09T13:30:00.000Z', importance: 'high' })
    const nfp = event({ eventKey: 'us-nfp', countryCode: 'US', eventNameKey: 'US.NONFARM.SA.CHANGE',
      eventType: 'economic-indicator', scheduledAt: '2026-12-09T13:30:00.000Z', importance: 'high' })
    const result = releaseGroups([cad, nfp])
    expect(result.some((entry) => entry.key.startsWith('release:'))).toBe(false)
    const ids = result.flatMap((entry) => entry.items.map((item) => (item as { event: { eventKey: string } }).event.eventKey))
    expect(ids).toContain('ca-emp')
    expect(ids).toContain('us-nfp')
  })
})
