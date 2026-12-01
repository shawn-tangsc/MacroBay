import { expect, it } from 'vitest'
import { marketCalendarEventLifecyclePolicy, providerLifecycleState } from '../../shared/marketCalendarEventLifecycle'
import { toCardEventFromOfficial, toCardEventFromProvider, withoutOfficialDuplicates } from './calendarCardEventProjection'

/**
 * 夹具按**真实签名**收窄（从函数参数取形状，不另写一份）：`provider` 这一侧的读数
 * 以前写成 `Record<string, unknown>`，于是它和 `providerLifecycleState` 的弱类型参数
 * 没有任何公共属性，TS 报 TS2559——那是夹具宽了，不是生产类型窄了。
 */
type ProviderRow = Parameters<typeof toCardEventFromProvider>[0]

const provider = (overrides: Partial<ProviderRow> = {}): ProviderRow => ({
  eventKey: 'market-observation-1', title: '零售销售(月率)', importance: 'high',
  eventType: 'economic-indicator', scheduledAt: '2026-10-13T12:30:00.000Z', sourceObservedAt: '2026-10-11T06:00:00.000Z', ...overrides
})

it('keeps an official event’s own lifecycle rather than deriving one', () => {
  const view = { eventKey: 'US.CPI', titleKey: 'cpi', importance: 'high' as const, lifecycleState: 'cancelled' as const, scheduledDate: '2026-10-13', detectedAt: '2026-10-11T06:00:00.000Z' }
  expect(toCardEventFromOfficial(view).lifecycleState).toBe('cancelled')
})

it('calls a provider row upcoming until it publishes a value', () => {
  // The rule that was missing: hard-coding `released` here had excluded every 0xRouter event.
  expect(providerLifecycleState(provider())).toBe('scheduled')
  expect(providerLifecycleState(provider({ providerActual: { displayValue: '0.3%' } }))).toBe('released')
  expect(toCardEventFromProvider(provider()).lifecycleState).toBe('scheduled')
  expect(marketCalendarEventLifecyclePolicy.releasedWhenValuePublished).toBe(true)
})

it('carries the provider country onto the card, and never invents one for the official route', () => {
  expect(toCardEventFromProvider(provider({ countryName: '美国' })).countryName).toBe('美国')
  // A provider row without one stays without one: no code, no guess.
  expect(toCardEventFromProvider(provider()).countryName).toBeUndefined()
  expect(toCardEventFromOfficial({ eventKey: 'US.CPI.RELEASE.2026-M09', titleKey: 'cpi', importance: 'high',
    lifecycleState: 'scheduled', scheduledDate: '2026-10-14', detectedAt: '2026-08-12T04:30:13.670Z' })).not.toHaveProperty('countryName')
})

it('never invents a cancellation the provider route cannot report', () => {
  // Absent, not withdrawn: both come back as scheduled/released, never `cancelled`.
  const states = [provider(), provider({ providerActual: { displayValue: '0.3%' } })].map(view => toCardEventFromProvider(view).lifecycleState)
  expect(states).not.toContain('cancelled')
})

it('carries the published values and the date the provider reported', () => {
  const mapped = toCardEventFromProvider(provider({ providerActual: { displayValue: '0.3%' }, providerPrevious: { displayValue: '0.1%' }, consensus: { displayValue: '0.2%' } }))
  expect(mapped).toMatchObject({ scheduledDate: '2026-10-13', actual: { displayValue: '0.3%' }, previous: { displayValue: '0.1%' }, consensus: { displayValue: '0.2%' } })
})

/**
 * 分级来自指标码（用户 2026-11-19）：指标行按码表取 `tier`，事件行与查不到的码是 `null`
 * ——「不在分级表里」和「没读到」不是一回事，但投影层只给 `null`，界面按 `null` 处理。
 */
it('carries the metric tier onto the card event, and leaves event rows untiered', () => {
  const indicator = toCardEventFromProvider({
    eventKey: 'row-1', eventNameKey: 'US.CPI.NSA.YOY', title: 'CPI 年率',
    eventType: 'economic-indicator', importance: 'medium',
    scheduledAt: '2026-11-10T13:30:00.000Z', sourceObservedAt: '2026-11-10T13:30:00.000Z'
  })
  expect(indicator.tier).toBe(1)
  const activity = toCardEventFromProvider({
    eventKey: 'row-2', eventNameKey: 'evt.central-bank-speech', title: '央行讲话',
    eventType: 'central-bank-activity', importance: 'high',
    scheduledAt: '2026-11-10T13:30:00.000Z', sourceObservedAt: '2026-11-10T13:30:00.000Z'
  })
  expect(activity.tier).toBeNull()
})

/**
 * 官方腿的国家不是「没有」，是**投影时丢了**（用户 2026-11-25 看到三条「未知国家 核心 PCE / GDP /
 * PCE 物价」）。契约里官方事件的 `countryCode` 是字面量 `'US'`——官方这路只有美国，
 * 所以带上它是**照抄事实**，不是编。名字由装配处按界面语言解，投影只负责搬运。
 */
it('carries the official route’s country instead of leaving it to the unknown-country fallback', () => {
  const event = toCardEventFromOfficial({
    eventKey: 'US.PCE.RELEASE.2026-10', titleKey: 'core-pce', countryCode: 'US', countryName: '美国',
    lifecycleState: 'scheduled', scheduledDate: '2026-11-25', scheduledAt: '2026-11-25T13:30:00.000Z',
    detectedAt: '2026-11-20T00:00:00.000Z'
  })
  expect(event.countryCode).toBe('US')
  expect(event.countryName).toBe('美国')
})

/**
 * 同一次发布在两路各有一份写法：官方腿按「发布族」一行（核心 PCE），标准表按指标码一行
 * （核心 PCE 年率）。两行都进「待发布」就是同一件事列两遍——用户看到的正是这样。
 *
 * 判据只用**已有的事实**：官方行的 `titleKey` 是发布族，市场行的 `eventNameKey` 查发布组表；
 * 族→组没登记的**不猜**，照列（宁多一行，不错杀一条官方独有的发布）。
 */
it('drops an official family row when the standard table already carries that release at the same instant', () => {
  const official = [
    { eventKey: 'o-pce', titleKey: 'core-pce', scheduledAt: '2026-11-25T13:30:00.000Z' },
    { eventKey: 'o-gdp', titleKey: 'gdp', scheduledAt: '2026-11-25T13:30:00.000Z' },
    { eventKey: 'o-fomc', titleKey: 'fomc', scheduledAt: '2026-11-25T19:00:00.000Z' }
  ]
  const market = [
    { eventNameKey: 'US.CORE_PCE.SA.YOY', scheduledAt: '2026-11-25T13:30:00.000Z' },
    { eventNameKey: 'US.GDP.SA.ANNUALIZED_QOQ', scheduledAt: '2026-11-25T13:30:00.000Z' }
  ]
  expect(withoutOfficialDuplicates(official, market).map(row => row.eventKey)).toEqual(['o-fomc'])

  // 标准表没有这一场时，官方行**照列**——那里没有重复，藏掉就是少一条发布。
  expect(withoutOfficialDuplicates(official, []).map(row => row.eventKey))
    .toEqual(['o-pce', 'o-gdp', 'o-fomc'])

  // 同一族但不同时刻是两场（改期后两条都该在），不能按族一刀切。
  const moved = [{ eventNameKey: 'US.CORE_PCE.SA.YOY', scheduledAt: '2026-11-26T13:30:00.000Z' }]
  expect(withoutOfficialDuplicates(official, moved).map(row => row.eventKey)).toEqual(['o-pce', 'o-gdp', 'o-fomc'])
})
