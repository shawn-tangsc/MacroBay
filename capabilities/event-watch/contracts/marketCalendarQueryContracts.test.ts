import { existsSync } from 'node:fs'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { MarketCalendarPage, MarketCalendarRefreshAttempt } from './marketCalendarQueryContracts'

async function contracts() {
  expect(existsSync(new URL('./marketCalendarQueryContracts.ts', import.meta.url))).toBe(true)
  return import('./marketCalendarQueryContracts')
}
const input = { month: '2026-09', locale: 'zh', asOf: '2026-09-10T00:00:00.000Z' } as const
const event = { eventKey: '00000000-0000-4000-8000-000000000001', title: 'Derived event', countryCode: null,
  eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-09-11T00:00:00.000Z',
  consensus: { displayValue: '0' }, providerPrevious: null, providerActual: { displayValue: '3' },
  source: 'Narwhal', sourceObservedAt: input.asOf, coverage: 'observed-unverified' }
describe('market calendar exact safe contracts', () => {
  it('admits only safe endpoint attempt state and timestamp separately from old data time', async () => {
    const c = await contracts()
    const sources = c.marketCalendarPublicPolicy.kinds.map(eventType => ({ eventType, status: 'success', sourceObservedAt: input.asOf,
      latestAttempt: { state: 'failed', attemptedAt: input.asOf } }))
    expect(c.isMarketCalendarRefreshResult({ state: 'partial', sources })).toBe(true)
    for (const latestAttempt of [{ state: 'failed', attemptedAt: 'bad' }, { state: 'failed', attemptedAt: input.asOf, body: 'private' },
      { state: 'unknown', attemptedAt: input.asOf }]) {
      expect(c.isMarketCalendarRefreshResult({ state: 'partial', sources: sources.map(source => ({ ...source, latestAttempt })) })).toBe(false)
    }
  })
  it('names the verdict and origin of an attempt, and only for a failure this boundary knows', async () => {
    const c = await contracts()
    const named = (latestAttempt: unknown) => c.isMarketCalendarRefreshResult({ state: 'partial',
      sources: c.marketCalendarPublicPolicy.kinds.map(eventType => ({ eventType, status: 'success', sourceObservedAt: input.asOf, latestAttempt })) })
    // This is what lets the page say "storage limited" about a refused automatic collection.
    expect(named({ state: 'failed', attemptedAt: input.asOf, failureCode: 'storage-pressure', trigger: 'automatic' })).toBe(true)
    expect(named({ state: 'succeeded', attemptedAt: input.asOf, trigger: 'manual' })).toBe(true)
    for (const latestAttempt of [
      { state: 'failed', attemptedAt: input.asOf, failureCode: 'private-verdict' },
      { state: 'succeeded', attemptedAt: input.asOf, failureCode: 'storage-pressure' },
      { state: 'failed', attemptedAt: input.asOf, trigger: 'private' },
      { state: 'failed', attemptedAt: input.asOf, failureCode: undefined }
    ]) expect(named(latestAttempt)).toBe(false)
    expect(c.marketCalendarPublicPolicy.refreshFailures).toContain('storage-pressure')
  })
  it('accepts a bounded linked projection without exposing evidence or provider identity', async () => {
    const c = await contracts()
    const officialLink = { officialEventKey: 'US.CPI.RELEASE.2026-M08', officialPeriodKey: '2026-M08',
      officialScheduledDate: '2026-09-11', officialScheduledAt: null, officialDetectedAt: input.asOf,
      timeDisplaySource: 'provider-scheduled', displayScheduledAt: event.scheduledAt }
    // coverage 是二值：数据商观测未核验，官方来源本身就是核验过的。瞎写的值仍被拒。
    expect(c.isMarketCalendarEvent({ ...event, coverage: 'available' })).toBe(true)
    expect(c.isMarketCalendarEvent({ ...event, coverage: 'observed-unverified' })).toBe(true)
    expect(c.isMarketCalendarEvent({ ...event, coverage: 'verified' })).toBe(false)
    expect(c.isMarketCalendarEvent({ ...event, officialLink })).toBe(true)
    for (const extra of [{ evidenceHash: 'a'.repeat(64) }, { indicatorId: 'private' }, { collectionId: 'private' },
      { timeDisplaySource: 'observed' }, { displayScheduledAt: input.asOf }, { officialDetectedAt: 'invalid' }]) {
      expect(c.isMarketCalendarEvent({ ...event, officialLink: { ...officialLink, ...extra } })).toBe(false)
    }
    let reads = 0
    expect(c.isMarketCalendarEvent({ ...event, officialLink: { ...officialLink, get evidenceHash() { reads++; return 'private' } } })).toBe(false)
    expect(reads).toBe(0)
  })
  it('accepts FOMC decision values carried by a central-bank-activity event', async () => {
    const c = await contracts()
    const fomc = { ...event, eventType: 'central-bank-activity', consensus: null,
      providerPrevious: { displayValue: '3.75%–4.00%' }, providerActual: { displayValue: '4.00%–4.25%' } }
    expect(c.isMarketCalendarEvent(fomc)).toBe(true)
    // financial-event 仍然结构性不带值，不能跟着放宽。
    expect(c.isMarketCalendarEvent({ ...fomc, eventType: 'financial-event' })).toBe(false)
  })
  it('admits the options venue as an event source (R46)', async () => {
    const c = await contracts()
    // 期权到期是 `financial-event`：三个发布值都必须为 null，来源是交易场所 feed。
    const optionsEvent = { ...event, eventType: 'financial-event', source: 'deribit-options',
      sourceFeedId: 'deribit-options', consensus: null, providerPrevious: null, providerActual: null }
    expect(c.isMarketCalendarEvent(optionsEvent)).toBe(true)
    // 闭集里没有它时整页判非法、行级断言仍全绿（假绿）；这里钉住它必须真的在闭集里。
    expect(c.marketCalendarPublicPolicy.sourceFeeds).toContain('deribit-options')
  })

  it('validates bounded scope without invoking accessors or accepting extra caller fields', async () => {
    const c = await contracts()
    expect(c.isMarketCalendarQuery(input)).toBe(true)
    for (const bad of [{ ...input, month: '2026-13' }, { ...input, locale: 'fr' }, { ...input, asOf: '2026-02-30T00:00:00.000Z' },
      { ...input, url: 'forbidden' }, { ...input, collectionId: 'forbidden' }, { ...input, cursor: '' }]) expect(c.isMarketCalendarQuery(bad)).toBe(false)
    let reads = 0
    expect(c.isMarketCalendarQuery({ ...input, get cursor() { reads++; return 'forbidden' } })).toBe(false)
    expect(reads).toBe(0)
  })
  it('preserves display-only zero and nullable country, rejects hidden or unsafe projection data', async () => {
    const c = await contracts()
    expect(c.isMarketCalendarEvent(event)).toBe(true)
    for (const bad of [{ ...event, rawRecordId: 'private' }, { ...event, countryCode: 'ZZ' },
      { ...event, consensus: { displayValue: '0', numericValue: 0 } }, { ...event, title: 'x'.repeat(1025) },
      { ...event, eventType: 'financial-event' }, { ...event, sourceObservedAt: 'invalid' }]) expect(c.isMarketCalendarEvent(bad)).toBe(false)
    const hidden = { ...event }; Object.defineProperty(hidden, 'token', { value: 'private' })
    expect(c.isMarketCalendarEvent(hidden)).toBe(false)
  })
  it('accepts a safe country name before an unknown code and rejects unsafe names', async () => {
    const c = await contracts()
    expect(c.isMarketCalendarEvent({ ...event, countryCode: 'CHN', countryName: '中国' })).toBe(true)
    expect(c.isMarketCalendarEvent({ ...event, countryCode: 'CHN', countryName: '中国\u0000' })).toBe(false)
    expect(c.isMarketCalendarEvent({ ...event, countryCode: 'CHN', countryName: 'x'.repeat(513) })).toBe(false)
    expect(c.isMarketCalendarEvent({ ...event, countryCode: 'US', countryName: undefined })).toBe(false)
  })
  it('keeps the batch verdict out of the layer the reader is shown', async () => {
    const c = await contracts()
    const page = { state: 'available', month: input.month, locale: input.locale, asOf: input.asOf, events: [event],
      sources: c.marketCalendarPublicPolicy.kinds.map((eventType, index) => ({ eventType,
        status: index === 0 ? 'success' : 'success-empty', sourceObservedAt: input.asOf })) }
    expect(c.isMarketCalendarPage(page, input)).toBe(true)
    // `partial` is the verdict of one batch. It is not a page state and not something a single source
    // attempt can be, so neither road into the reader-visible layer accepts it. Loosening either one
    // is how the internal word would end up in front of a reader.
    expectTypeOf<MarketCalendarRefreshAttempt['state']>().toEqualTypeOf<'succeeded' | 'failed'>()
    expectTypeOf<MarketCalendarPage['state']>().toEqualTypeOf<'available' | 'unavailable'>()
    expect(c.isMarketCalendarPage({ ...page, state: 'partial' }, input)).toBe(false)
    expect(c.isMarketCalendarPage({ ...page, sources: page.sources.map((source, index) => index === 0
      ? { ...source, latestAttempt: { state: 'partial', attemptedAt: input.asOf } } : source) }, input)).toBe(false)
    // The batch result still carries it, because that is where the reader's sentence comes from.
    expect(c.isMarketCalendarRefreshResult({ state: 'partial', sources: page.sources })).toBe(true)
  })
  it('rejects sparse, accessor-backed, or extended public arrays', async () => {
    const c = await contracts()
    const events = [event]
    const sources = [{ eventType: 'economic-indicator', status: 'success', sourceObservedAt: input.asOf }]
    const page = { state: 'available', month: input.month, locale: input.locale, asOf: input.asOf, events, sources: [
      sources[0], { eventType: 'financial-event', status: 'success-empty', sourceObservedAt: input.asOf },
      { eventType: 'central-bank-activity', status: 'success-empty', sourceObservedAt: input.asOf }
    ] }
    expect(c.isMarketCalendarPage(page, input)).toBe(true)
    const extended = [...events] as unknown[] & { rawRecordId?: string }
    extended.rawRecordId = 'private'
    expect(c.isMarketCalendarPage({ ...page, events: extended }, input)).toBe(false)
    const sparse = [] as unknown[]
    sparse.length = 1
    expect(c.isMarketCalendarPage({ ...page, events: sparse }, input)).toBe(false)
    let reads = 0
    const accessor = [event]
    Object.defineProperty(accessor, '0', { get() { reads++; return event } })
    expect(c.isMarketCalendarPage({ ...page, events: accessor }, input)).toBe(false)
    expect(reads).toBe(0)
    const extraSources = [...page.sources]
    Object.defineProperty(extraSources, 'rawRecordId', { value: 'private', enumerable: true })
    expect(c.isMarketCalendarRefreshResult({ state: 'completed', sources: extraSources })).toBe(false)
    expect(c.isMarketCalendarPage({ ...page, sources: extraSources }, input)).toBe(false)
  })
})

describe('day notes (R47 §5.1)', () => {
  const base = async () => {
    const c = await contracts()
    const page = { state: 'available' as const, month: input.month, locale: input.locale, asOf: input.asOf, events: [event],
      sources: c.marketCalendarPublicPolicy.kinds.map((eventType, index) => ({ eventType,
        status: index === 0 ? 'success' as const : 'success-empty' as const, sourceObservedAt: input.asOf })) }
    return { c, page }
  }

  it('accepts the four marker kinds, one row per day, inside the queried month', async () => {
    const { c, page } = await base()
    const dayNotes = [
      { day: `${input.month}-26`, closed: { exchange: 'XNYS', dayType: 'full' }, holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } },
      { day: `${input.month}-27`, earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' } },
      { day: `${input.month}-30`, lateOpen: { exchange: 'XNYS', openLocal: '10:00' } },
      { day: `${input.month}-12`, holiday: { scope: 'USA', name: 'Columbus Day', key: 'columbus_day' } }
    ]
    expect(c.isMarketCalendarPage({ ...page, dayNotes, dayNotesState: 'available' }, input)).toBe(true)
    // 只留时刻、不画「依据」的延后开市：源没给时刻也合法。
    expect(c.isMarketCalendarPage({ ...page, dayNotes: [{ day: `${input.month}-30`, lateOpen: { exchange: 'XNYS' } }], dayNotesState: 'available' }, input)).toBe(true)
  })

  it('carries the exchange holiday name beside the federal one, never merged into it', async () => {
    const { c, page } = await base()
    const withName = (exchangeHoliday: unknown, extra: Record<string, unknown> = {}) =>
      c.isMarketCalendarPage({ ...page, dayNotesState: 'available',
        dayNotes: [{ day: `${input.month}-26`, closed: { exchange: 'XNYS', dayType: 'full' }, ...extra, exchangeHoliday }] }, input)
    // 两个口径并列：联邦的 `holiday` 与交易所的 `exchangeHoliday` 是同一天的两件事，不是一个字段。
    expect(withName({ exchange: 'XNYS', name: 'Good Friday', key: 'good_friday' })).toBe(true)
    expect(withName({ exchange: 'XNYS', name: 'Thanksgiving Day', key: 'thanksgiving_day' },
      { holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } })).toBe(true)
    // 缺 `key` / 别的交易所 / 空名字 / 多一个键：这四种都是别的来源或另一个口径，不许混进来。
    expect(withName({ exchange: 'XNYS', name: 'Good Friday' })).toBe(false)
    expect(withName({ exchange: 'XNAS', name: 'Good Friday', key: 'good_friday' })).toBe(false)
    expect(withName({ exchange: 'XNYS', name: '', key: 'good_friday' })).toBe(false)
    expect(withName({ exchange: 'XNYS', name: 'Good Friday', key: 'good_friday', merged: true })).toBe(false)
    // 空白名字同空串：契约只判长度的话，「 」会一路走到「休市（ ）」。
    expect(withName({ exchange: 'XNYS', name: '   ', key: 'good_friday' })).toBe(false)
    // 交易所名字只能是**注脚**：它自己撑不起一天，否则月格会把这天折成「联邦假日」。
    expect(c.isMarketCalendarPage({ ...page, dayNotesState: 'available',
      dayNotes: [{ day: `${input.month}-26`, exchangeHoliday: { exchange: 'XNYS', name: 'Good Friday', key: 'good_friday' } }] },
    input)).toBe(false)
    // 没有名字就不要这个键：空串走到文案里就是「休市（）」。
    expect(c.isMarketCalendarPage({ ...page, dayNotesState: 'available',
      dayNotes: [{ day: `${input.month}-26`, closed: { exchange: 'XNYS', dayType: 'full' } }] }, input)).toBe(true)
  })

  it('rejects day notes that could be rendered as a different claim', async () => {
    const { c, page } = await base()
    const reject = (dayNotes: unknown, dayNotesState: string) =>
      c.isMarketCalendarPage({ ...page, dayNotes, dayNotesState }, input)
    // 上一年的休市挂在读不到的三态上，会被读成这一年的。
    expect(reject([{ day: '2025-11-26', closed: { exchange: 'XNYS' } }], 'available')).toBe(false)
    // 读不到 / 源被关时不许带标记。
    expect(reject([{ day: `${input.month}-26`, closed: { exchange: 'XNYS' } }], 'unavailable')).toBe(false)
    expect(reject([{ day: `${input.month}-26`, closed: { exchange: 'XNYS' } }], 'disabled')).toBe(false)
    // 同一天两条标记：一天只许一条。
    expect(reject([
      { day: `${input.month}-26`, closed: { exchange: 'XNYS' } },
      { day: `${input.month}-26`, holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' } }
    ], 'available')).toBe(false)
    // 半日市没有收盘时刻，或者时刻不是 HH:MM。
    expect(reject([{ day: `${input.month}-27`, earlyClose: { exchange: 'XNYS' } }], 'available')).toBe(false)
    expect(reject([{ day: `${input.month}-27`, earlyClose: { exchange: 'XNYS', closeLocal: '1 pm' } }], 'available')).toBe(false)
    // 别的交易所 / 别的辖区套美国标记。
    expect(reject([{ day: `${input.month}-26`, closed: { exchange: 'XNAS' } }], 'available')).toBe(false)
    expect(reject([{ day: `${input.month}-26`, holiday: { scope: 'DEU', name: 'Tag der Deutschen Einheit', key: 'german_unity' } }], 'available')).toBe(false)
    // 空对象：一天什么都没有，不许占位。
    expect(reject([{ day: `${input.month}-26` }], 'available')).toBe(false)
    // 三态闭集外。
    expect(reject([], 'partial')).toBe(false)
  })
})

describe('options expiry numbers (R46 §7.2)', () => {
  const base = async () => {
    const c = await contracts()
    const page = { state: 'available' as const, month: input.month, locale: input.locale, asOf: input.asOf, events: [event],
      sources: c.marketCalendarPublicPolicy.kinds.map((eventType, index) => ({ eventType,
        status: index === 0 ? 'success' as const : 'success-empty' as const, sourceObservedAt: input.asOf })) }
    return { c, page }
  }
  const available = {
    day: `${input.month}-27`, state: 'available', significance: 'not-important', snapshotAt: input.asOf,
    btc: { notionalUsd: 6_000_000, callShare: 0.4, putShare: 0.6 },
    eth: { notionalUsd: 500_000, callShare: 0.2, putShare: 0.8 },
    totalNotionalUsd: 6_500_000
  }

  it('accepts both legs with a total, and a single known leg without one', async () => {
    const { c, page } = await base()
    expect(c.isMarketCalendarPage({ ...page, optionsExpiry: [available] }, input)).toBe(true)
    // 详情允许一条有数一条缺：合计位必须空着——但那一份快照的时刻必须在，否则读者分不清新旧。
    expect(c.isMarketCalendarPage({ ...page, optionsExpiry: [{
      day: `${input.month}-27`, state: 'unreadable', snapshotAt: input.asOf,
      btc: { notionalUsd: 6_000_000, callShare: 0.4, putShare: 0.6 }
    }] }, input)).toBe(true)
    expect(c.isMarketCalendarPage({ ...page, optionsExpiry: [{ day: `${input.month}-27`, state: 'not-collected' }] }, input)).toBe(true)
  })

  it('rejects a total built from one leg, or numbers on a "nothing collected" day', async () => {
    const { c, page } = await base()
    const reject = (optionsExpiry: unknown) => c.isMarketCalendarPage({ ...page, optionsExpiry }, input)
    // 一条腿当合计：整格必须是「未提供」。
    expect(reject([{ ...available, eth: undefined }])).toBe(false)
    expect(reject([{ day: `${input.month}-27`, state: 'unreadable', btc: available.btc, totalNotionalUsd: 6_000_000 }])).toBe(false)
    // available 缺一条腿或合计。
    expect(reject([{ ...available, eth: undefined }])).toBe(false)
    expect(reject([{ ...available, totalNotionalUsd: undefined }])).toBe(false)
    // 还没采到就不许带数。
    expect(reject([{ day: `${input.month}-27`, state: 'not-collected', btc: available.btc }])).toBe(false)
    // 占比要成对且和为 1。
    expect(reject([{ ...available, btc: { notionalUsd: 1, callShare: 0.4 } }])).toBe(false)
    expect(reject([{ ...available, btc: { notionalUsd: 1, callShare: 0.4, putShare: 0.5 } }])).toBe(false)
    expect(reject([{ ...available, btc: { notionalUsd: 1, callShare: 1.4, putShare: -0.4 } }])).toBe(false)
    // 别国的月、重复的一天、未定义态。
    expect(reject([{ ...available, day: '2026-13-01' }])).toBe(false)
    expect(reject([available, available])).toBe(false)
    expect(reject([{ ...available, state: 'maybe' }])).toBe(false)
  })

  /**
   * 服务层到处 `Object.freeze`（`calendarDayNotesToPageNotes`、`readOptionsExpiryPageEntries` 的出口）。
   * 冻结数组的元素描述符是 `writable:false / configurable:false`——校验器拒它，就是读侧拒自己的
   * 合法产出：整页被判非法、降成 `unavailable`，连事件一起消失（真机 2026-11-26）。
   * 校验要判的是「是不是普通的、数据型的数组」，冻结与否与这件事无关。
   */
  it('accepts a page whose month-level arrays are frozen, as the service layer produces them', async () => {
    const { c, page } = await base()
    const dayNotes = [{ day: `${input.month}-26`, closed: { exchange: 'XNYS' as const },
      holiday: { scope: 'USA' as const, name: 'Thanksgiving Day', key: 'thanksgiving_day' } }]
    const optionsExpiry = [{ day: `${input.month}-27`, state: 'not-collected' as const }]
    // 先证内容合法：同一份数据不冻结时页是合法的，所以下面为假只可能是冻结这一件事。
    expect(c.isMarketCalendarPage({ ...page, dayNotesState: 'available', dayNotes, optionsExpiry }, input)).toBe(true)
    const frozenPage = { ...page, dayNotesState: 'available',
      dayNotes: Object.freeze(dayNotes.map((note) => Object.freeze(note))),
      optionsExpiry: Object.freeze(optionsExpiry.map((entry) => Object.freeze(entry))) }
    expect(Object.isFrozen(frozenPage.dayNotes)).toBe(true)
    expect(c.isMarketCalendarPage(frozenPage, input)).toBe(true)
  })

  it('rejects a total that is not the sum of both legs, and any number without a snapshot instant', async () => {
    const { c, page } = await base()
    const reject = (optionsExpiry: unknown) => c.isMarketCalendarPage({ ...page, optionsExpiry }, input)
    // 合计 = 1，两腿是 6e6 + 5e5：这个数只能是自己编的，校验不许放行。
    expect(reject([{ ...available, totalNotionalUsd: 1 }])).toBe(false)
    // 合计必须等于两腿之和（±1 容差，覆盖浮点求和）。
    expect(c.isMarketCalendarPage({ ...page, optionsExpiry: [{ ...available, totalNotionalUsd: 6_500_001 }] }, input)).toBe(true)
    // 有腿 / 有合计就必须有那一份快照的时刻：否则读者把两次采集的数当成同一刻。
    expect(reject([{ ...available, snapshotAt: undefined }])).toBe(false)
    expect(reject([{ day: `${input.month}-27`, state: 'unreadable',
      btc: { notionalUsd: 6_000_000, callShare: 0.4, putShare: 0.6 } }])).toBe(false)
    expect(reject([{ day: `${input.month}-27`, state: 'missing-underlying-price',
      eth: { notionalUsd: 500_000, callShare: 0.2, putShare: 0.8 } }])).toBe(false)
  })
})

/**
 * 来源闭集**只许一处**：feed 闭集 + 两个还没迁移完的旧源值 + `unspecified`。
 * 渲染层原来手写 `'Narwhal' | '0xRouter'`，加交易场所之后到期那条被界面丢掉（2026-11-27 真机）。
 */
describe('event source closed set', () => {
  it('accepts every feed id, the two legacy values and unspecified — and nothing else', async () => {
    const c = await contracts()
    for (const source of [...c.marketCalendarPublicPolicy.sourceFeeds, 'Narwhal', '0xRouter', 'unspecified']) {
      expect(c.isMarketCalendarEventSource(source)).toBe(true)
    }
    for (const source of ['deribit', 'venue', 'BLS', '', undefined, null, 1]) {
      expect(c.isMarketCalendarEventSource(source)).toBe(false)
    }
    // 行级校验与这个谓词是同一处判据：新来源进来不用改两遍。
    expect(c.isMarketCalendarEvent({ ...event, source: 'deribit-options' })).toBe(true)
    expect(c.isMarketCalendarEvent({ ...event, source: 'deribit' })).toBe(false)
  })
})
