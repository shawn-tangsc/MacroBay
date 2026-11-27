import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { MACRO_ECONOMIC_CALENDAR_IPC_METHODS } from '../../../../contracts/macro/economicCalendarQueryContracts'
import { registerMacroEconomicCalendarIpc } from './registerMacroEconomicCalendarIpc'
import { marketCalendarPublicPolicy, type MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from '../marketCalendarStandardTable'

describe('registerMacroEconomicCalendarIpc', () => {
  /**
   * 渲染口这条路的页是**按观测重建**的，本身没有月级字段（`dayNotes` / `dayNotesState` /
   * `optionsExpiry`）——只有标准月读那一侧才有。不补，月格就没有休市短词、也没有到期规模
   * （真机 2026-11-26）。红证就出在这一层：组合层那份用例全绿，而真机是空的。
   */
  it('adds the month-level fields the source page does not carry, before validating the page', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const input = { month: '2026-11', locale: 'zh', asOf: '2026-11-25T00:00:00.000Z' } as const
    const expiryEvent = { eventKey: '00000000-0000-4000-8000-0000000000e1', title: 'BTC/ETH 期权月度到期',
      countryCode: 'GLB', eventType: 'financial-event', importance: 'high', scheduledAt: '2026-11-27T08:00:00.000Z',
      consensus: null, providerPrevious: null, providerActual: null, source: 'Narwhal',
      sourceObservedAt: input.asOf, coverage: 'observed-unverified', eventNameKey: 'evt.options-expiry' }
    const page = { state: 'available', ...input, events: [expiryEvent], sources: marketCalendarPublicPolicy.kinds.map(eventType =>
      ({ eventType, status: 'unavailable', sourceObservedAt: null })) }
    // 供应商按服务层的真实形态返回：数组与条目都是冻结的（`calendarDayNotesToPageNotes` /
    // `readOptionsExpiryPageEntries` 的出口）。喂可变数组曾让这条用例全绿而真机整页为空。
    const dayNote = Object.freeze({ day: '2026-11-26', closed: Object.freeze({ exchange: 'XNYS' as const, dayType: 'full' }) })
    const optionsExpiry = Object.freeze([Object.freeze({ day: '2026-11-27', state: 'not-collected' as const })])
    const optionsExpiryDays: (readonly string[])[] = []
    registerMacroEconomicCalendarIpc((_id, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {} as never, undefined, undefined, undefined, undefined, undefined,
    { queryMonth: vi.fn(() => page), refresh: vi.fn(async () => ({ state: 'unavailable', sources: [], failureCode: 'disabled' })) } as never,
    undefined, undefined,
    {
      dayNotes: () => ({ state: 'available' as const, notes: Object.freeze([dayNote]) }),
      // 「问哪几天」由供应商给（判据 `optionsExpiryDaysForMonth`：事件日 ∪ 到期表里这个月有行的天）。
      optionsExpiryDays: () => Object.freeze(['2026-11-27']),
      optionsExpiry: (days) => { optionsExpiryDays.push(days); return optionsExpiry }
    })
    const query = handlers.get(marketCalendarPublicPolicy.methods.query)
    const result = await query!(input) as Record<string, unknown>
    expect(result.dayNotesState).toBe('available')
    expect(result.dayNotes).toEqual([dayNote])
    expect(result.optionsExpiry).toEqual(optionsExpiry)
    // 问的是供应商给的那几天，不是整页每一天。
    expect(optionsExpiryDays).toEqual([['2026-11-27']])
  })

  /**
   * 期权到期这一族**只落标准表**（规则生成的，按月最后一个周五），观测表里 0 行。渲染口这条读口
   * 按观测重建页，所以 `events` 里没有到期那一行；而规模是挂在「有没有到期事件」上的，于是
   * 数字也无从算起。真机 2026-11-27：格子里只有「美股半日市 9+」，到期一点都没有。
   *
   * 红证：改前实跑 `AssertionError: expected [] to deeply equal [ '…e2' ]`（`result.events`
   * 里没有到期那一行，`optionsExpiry` 也没有 11-27）。
   */
  it('merges the options-expiry event the observation page does not carry, then reads its size', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const input = { month: '2026-11', locale: 'zh', asOf: '2026-11-26T06:00:00.000Z' } as const
    const storedEvent = { eventKey: '00000000-0000-4000-8000-0000000000e0', title: '美国 核心 PCE 物价指数',
      countryCode: 'US', eventType: 'economic-indicator', importance: 'medium',
      scheduledAt: '2026-11-25T13:30:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
      source: 'Narwhal', sourceObservedAt: '2026-11-25T13:31:00.000Z', coverage: 'observed-unverified' }
    const page = { state: 'available', ...input, events: [storedEvent],
      sources: marketCalendarPublicPolicy.kinds.map(eventType => ({ eventType, status: 'unavailable', sourceObservedAt: null })) }
    // 标准表里那一条：08:00Z、GLB、事件码 `evt.options-expiry`。
    const expiryEvent: MarketCalendarEvent = { eventKey: '00000000-0000-4000-8000-0000000000e2', title: 'BTC/ETH 期权月度到期',
      countryCode: 'GLB', eventType: 'financial-event', importance: 'high',
      scheduledAt: '2026-11-27T08:00:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
      source: 'deribit-options', sourceFeedId: 'deribit-options',
      sourceObservedAt: '2026-11-26T00:27:42.685Z', coverage: 'observed-unverified', eventNameKey: 'evt.options-expiry' }
    const optionsExpiry = [{ day: '2026-11-27', state: 'not-collected' as const }]
    const daysAsked: (readonly string[])[] = []
    registerMacroEconomicCalendarIpc((_id, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {} as never, undefined, undefined, undefined, undefined, undefined,
    { queryMonth: vi.fn(() => page), refresh: vi.fn(async () => ({ state: 'unavailable', sources: [], failureCode: 'disabled' })) } as never,
    undefined, undefined,
    { dayNotes: () => ({ state: 'available' as const, notes: [] }),
      optionsExpiryDays: () => Object.freeze(['2026-11-27']),
      optionsExpiry: (days) => { daysAsked.push(days); return optionsExpiry },
      venueEvents: () => [expiryEvent] })
    const query = handlers.get(marketCalendarPublicPolicy.methods.query)
    const result = await query!(input) as { events?: { eventKey: string }[]; optionsExpiry?: unknown }
    // 一页里同时有观测事件与标准表那一行，**按 eventKey 去重**，各出现一次。
    expect((result.events ?? []).map(event => event.eventKey))
      .toEqual([storedEvent.eventKey, expiryEvent.eventKey])
    // 规模按**并完之后**的到期日取，不是按 store 页原来那些天。
    expect(result.optionsExpiry).toEqual(optionsExpiry)
    expect(daysAsked).toEqual([['2026-11-27']])
  })

  it('keeps what the source page already carries and never fills an unavailable page', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const input = { month: '2026-11', locale: 'zh', asOf: '2026-11-25T00:00:00.000Z' } as const
    const ownNote = { day: '2026-11-26', closed: { exchange: 'XNYS' as const } }
    const page = { state: 'available', ...input, events: [], dayNotesState: 'available', dayNotes: [ownNote],
      optionsExpiry: [{ day: '2026-11-27', state: 'not-collected' as const }],
      sources: marketCalendarPublicPolicy.kinds.map(eventType => ({ eventType, status: 'unavailable', sourceObservedAt: null })) }
    const dayNotes = vi.fn(() => ({ state: 'disabled' as const, notes: [] }))
    const optionsExpiryDays = vi.fn(() => ['2026-11-20'])
    const optionsExpiry = vi.fn(() => [{ day: '2026-11-20', state: 'not-collected' as const }])
    registerMacroEconomicCalendarIpc((_id, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {} as never, undefined, undefined, undefined, undefined, undefined,
    { queryMonth: vi.fn(() => page), refresh: vi.fn(async () => ({ state: 'unavailable', sources: [], failureCode: 'disabled' })) } as never,
    undefined, undefined, { dayNotes, optionsExpiryDays, optionsExpiry })
    const query = handlers.get(marketCalendarPublicPolicy.methods.query)
    const result = await query!(input) as Record<string, unknown>
    // 源页带了的以源页为准：一个字段只有一处出处，补值不许把它覆盖掉。
    expect(result.dayNotesState).toBe('available')
    expect(result.dayNotes).toEqual([ownNote])
    expect(result.optionsExpiry).toEqual([{ day: '2026-11-27', state: 'not-collected' }])
    expect(dayNotes).not.toHaveBeenCalled()
    expect(optionsExpiryDays).not.toHaveBeenCalled()
    expect(optionsExpiry).not.toHaveBeenCalled()
  })

  it('registers exact market refresh/query boundaries and rejects unsafe service responses', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const scope = { month: '2026-09', locale: 'zh' }
    const input = { ...scope, asOf: '2026-09-10T00:00:00.000Z' }
    const page = { state: 'available', ...input, events: [], sources: marketCalendarPublicPolicy.kinds.map(eventType =>
      ({ eventType, status: 'unavailable', sourceObservedAt: null })) }
    const market = { queryMonth: vi.fn(() => page), refresh: vi.fn(async () => ({ state: 'unavailable', sources: [], failureCode: 'disabled' })) }
    registerMacroEconomicCalendarIpc((_id, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {} as never, undefined, undefined, undefined, undefined, undefined, market)
    const query = handlers.get(marketCalendarPublicPolicy.methods.query)
    const refresh = handlers.get(marketCalendarPublicPolicy.methods.refresh)
    expect(query).toBeTypeOf('function'); expect(refresh).toBeTypeOf('function')
    expect(await query!(input)).toEqual(page)
    expect(await refresh!(scope)).toEqual({ state: 'unavailable', sources: [], failureCode: 'disabled' })
    expect(await refresh!({ ...scope, apiKey: 'forbidden' })).toMatchObject({ state: 'unavailable' })
    expect(market.refresh).toHaveBeenCalledOnce()
    market.queryMonth.mockReturnValue({ ...page, body: 'forbidden' } as never)
    expect(await query!(input)).toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
  })
  /**
   * BLS 自动同步已停（2026-11-08，源头在 CDN 边缘 403；判定与取证见
   * `bls-schedule-catch-up/blsOfficialCalendarAvailability.ts`）。入口保留、请求不发：
   * 这条用例钉的是「**一次同步都没有发生**」，不只是把 `completed` 换成 `unavailable`——
   * 断言 `sync` 的调用计数为 0，接回真请求就会红。
   */
  it('answers unavailable for the BLS schedule sync without calling the sync service', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const sync = vi.fn(async () => ({ state: 'completed', schedule: 'unchanged', values: { cpi: 'current', employment: 'updated' } }))
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, undefined, undefined, { sync } as never)

    const handler = handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.syncBlsEmploymentSchedule)
    await expect(handler?.({ year: '2026' })).resolves.toEqual({ state: 'unavailable' })
    // 服务就算会返回"成功"，结果也不许从它那儿来：同一次调用只回答「读不到」。
    await expect(handler?.({ year: '2026' })).resolves.toEqual({ state: 'unavailable' })
    expect(sync).not.toHaveBeenCalled()
  })
  it('registers only the sealed confirmed FOMC refresh result and redacts dependency fields', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const refresh = vi.fn()
      .mockResolvedValueOnce({ state: 'updated' })
      .mockResolvedValueOnce({ state: 'updated', sourceUrl: 'https://secret.example.test', body: 'raw', evidenceHash: 'hash' })
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, undefined, undefined, undefined, { refresh } as never)

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshFedFomcDecision)?.({ eventKey: 'US.FOMC.2026-07-29', confirmed: true })).resolves.toEqual({ state: 'updated' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshFedFomcDecision)?.({ eventKey: 'US.FOMC.2026-07-29', confirmed: true })).resolves.toEqual({ state: 'unavailable' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshFedFomcDecision)?.({ eventKey: 'US.FOMC.2026-07-29', confirmed: false })).resolves.toEqual({ state: 'unavailable' })
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('registers the sealed confirmed BLS employment refresh route and never reaches the service', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const refresh = vi.fn(async () => ({ state: 'updated', rawBody: 'sensitive' }))
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, undefined, { refresh } as never)

    const handler = handlers.get('intelligence.macro.economicCalendar.refreshBlsEmploymentRelease')
    // 形状合规的已确认请求也必须落回「读不到」：停用不看请求写得多对。
    await expect(handler?.({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.group', confirmed: true })).resolves.toEqual({ state: 'unavailable' })
    // 未确认、以及多带字段的请求，同样在读不到这一侧被挡住，且都不触达服务。
    await expect(handler?.({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.group', confirmed: false })).resolves.toEqual({ state: 'unavailable' })
    await expect(handler?.({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.group', confirmed: true, extra: 'hostile' })).resolves.toEqual({ state: 'unavailable' })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('never consults the BLS refresh service, whichever state it would have returned', async () => {
    // 三种服务返回值各试一遍：结论都必须是「读不到」，且服务一次都没被调用——否则哪天有人
    // 把入口接回真请求，这三档里至少一档会让它变绿。
    for (const state of ['updated', 'unchanged', 'unavailable'] as const) {
      const handlers = new Map<string, (payload: unknown) => unknown>()
      const refresh = vi.fn(() => ({ state }))
      registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
        listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
      } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, undefined, { refresh } as never)

      await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.refreshBlsEmploymentRelease)?.({ eventKey: 'US.CPI.RELEASE.2026-M07', confirmed: true })).resolves.toEqual({ state: 'unavailable' })
      expect(refresh).not.toHaveBeenCalled()
    }
  })
  it('accepts only a fixed provider input for the provider-scoped safe connection method', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const connection = { testProviderConnection: vi.fn(async () => ({ state: 'succeeded' })) }
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, connection as never)

    await expect(handlers.get('intelligence.macro.economicCalendar.testProviderConnection')?.({ providerId: 'macro-calendar-fed' })).resolves.toEqual({ state: 'succeeded' })
    await expect(handlers.get('intelligence.macro.economicCalendar.testProviderConnection')?.({ providerId: 'macro-calendar-fed', extra: true })).resolves.toEqual({ state: 'failed', failureCode: 'response-unavailable' })
    expect(connection.testProviderConnection).toHaveBeenCalledWith('macro-calendar-fed')
  })

  it('rejects a foreign provider before invoking the Macro Calendar connection service', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const connection = { testProviderConnection: vi.fn(async () => ({ state: 'succeeded' })) }
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, connection as never)

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection)?.({ providerId: 'macro-calendar-bls' })).resolves.toEqual({ state: 'failed', failureCode: 'response-unavailable' })
    expect(connection.testProviderConnection).not.toHaveBeenCalled()
  })

  it('fails closed for an accessor provider input before invoking the connection service', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const connection = { testProviderConnection: vi.fn(async () => ({ state: 'succeeded' })) }
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, connection as never)
    const payload = Object.defineProperty({}, 'providerId', { enumerable: true, get: () => 'macro-calendar-fed' })

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection)?.(payload)).resolves.toEqual({ state: 'failed', failureCode: 'response-unavailable' })
    expect(connection.testProviderConnection).not.toHaveBeenCalled()
  })

  it('fails closed for a non-plain provider input before invoking the connection service', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const connection = { testProviderConnection: vi.fn(async () => ({ state: 'succeeded' })) }
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, undefined, undefined, connection as never)
    const payload = Object.assign(Object.create({ inherited: 'foreign' }), { providerId: 'macro-calendar-fed' })

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.testProviderConnection)?.(payload)).resolves.toEqual({ state: 'failed', failureCode: 'response-unavailable' })
    expect(connection.testProviderConnection).not.toHaveBeenCalled()
  })

  it('fails closed for an accessor provider-save input before invoking settings', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const saveProfile = vi.fn(async () => ({ state: 'failed', failureCode: 'provider-settings-unavailable' }))
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, {
      getPageState: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' }),
      saveProfile,
      runProviderNow: () => ({ state: 'failed', failureCode: 'provider-settings-unavailable' }),
      getProviderHealth: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' }),
      getProviderSchedule: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' })
    } as never)
    const payload = Object.defineProperties({}, {
      providerId: { enumerable: true, get: () => 'macro-calendar-fed' },
      enabled: { enumerable: true, value: true }
    })

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile)?.(payload)).resolves.toEqual({ state: 'failed', failureCode: 'provider-settings-unavailable' })
    expect(saveProfile).not.toHaveBeenCalled()
  })
  it('registers exactly the two read-only calendar methods and returns safe invalid results', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const importService = {
      preview: () => ({ state: 'failed', failureCode: 'invalid-file' }),
      import: () => ({ state: 'failed', failureCode: 'invalid-file' })
    }
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, importService as never)

    // 17 read methods (freshness + 未映射月读 + 事件清单 + 映射规则 + 码表 + 事件页读口
    // + 各来源记录 + 数值修订审计) plus the two release-time writes the reader's editor uses,
    // plus the two writes for the reader's own consensus/actual values.
    expect([...handlers]).toHaveLength(23)
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.queryMonth)?.({ month: '2026-08' })).resolves.toEqual({ state: 'unavailable', failureCode: 'query-input-invalid' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getEventDetail)?.({ eventKey: 'US.FOMC.2026-12-09', asOf: '2026-08-04T00:00:00.000Z' })).resolves.toEqual({ state: 'unavailable', failureCode: 'event-not-found' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs)?.({ body: 'bad', truncated: false })).resolves.toEqual({ state: 'failed', failureCode: 'invalid-file' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs)?.({ body: 'bad', truncated: false })).resolves.toEqual({ state: 'failed', failureCode: 'invalid-file' })
    // 没有装配覆盖存储时这两条写入一律 `rejected`，不假装存上了。
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.setManualValue)?.({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: '3.5' })).resolves.toEqual({ state: 'rejected' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.clearManualValue)?.({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09' })).resolves.toEqual({ state: 'rejected' })
  })

  it('registers fixed provider settings IPC methods and redacts malformed runtime service output', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, {
      getPageState: () => ({ state: 'available', providers: [], sourceUrl: 'https://secret.example.test' }),
      saveProfile: () => ({ state: 'saved', provider: { sourceUrl: 'https://secret.example.test' } }),
      runProviderNow: () => ({ state: 'queued', providerId: 'macro-calendar-fed', credential: 'secret' }),
      getProviderHealth: () => ({ state: 'available', providers: [] })
    } as never)

    // 28 = 23 + 事件清单读口 + 映射规则读口 + 码表读口 + 事件页读口 + 各来源记录读口
    // + 数值修订审计读口（均为渲染专用只读路由）
    expect([...handlers]).toHaveLength(28)
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderPageState)?.({})).resolves.toEqual({ state: 'unavailable', failureCode: 'provider-settings-unavailable' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.saveProviderProfile)?.({ providerId: 'macro-calendar-fed', enabled: true, sourceUrl: 'https://secret.example.test' })).resolves.toEqual({ state: 'failed', failureCode: 'provider-settings-unavailable' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow)?.({ providerId: 'macro-calendar-fed' })).resolves.toEqual({ state: 'failed', failureCode: 'provider-settings-unavailable' })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.getProviderHealth)?.({ providerId: 'macro-calendar-fed', credential: 'secret' })).resolves.toEqual({ state: 'unavailable', failureCode: 'provider-settings-unavailable' })
  })

  it.each([
    [{ state: 'completed', providerId: 'macro-calendar-fed', outcome: 'succeeded' }, { state: 'completed', providerId: 'macro-calendar-fed', outcome: 'succeeded' }],
    [{ state: 'completed', providerId: 'macro-calendar-fed', outcome: 'failed' }, { state: 'completed', providerId: 'macro-calendar-fed', outcome: 'failed' }],
    [{ state: 'completed', providerId: 'macro-calendar-bea', outcome: 'succeeded' }, { state: 'failed', failureCode: 'provider-settings-unavailable' }],
    [{ state: 'completed', providerId: 'macro-calendar-fed', outcome: 'succeeded', extra: 'secret' }, { state: 'failed', failureCode: 'provider-settings-unavailable' }]
  ])('reconstructs only exact completion outcome %o', async (serviceResult, expected) => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, {
      getPageState: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' }),
      saveProfile: () => ({ state: 'failed', failureCode: 'provider-settings-unavailable' }),
      runProviderNow: () => serviceResult,
      getProviderHealth: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' })
    } as never)

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow)?.({ providerId: 'macro-calendar-fed' })).resolves.toEqual(expected)
  })

  it('fails closed for a throwing Proxy input without invoking the provider service', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    const runProviderNow = vi.fn(() => ({ state: 'completed', providerId: 'macro-calendar-fed', outcome: 'succeeded' }))
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never, {
      getPageState: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' }),
      saveProfile: () => ({ state: 'failed', failureCode: 'provider-settings-unavailable' }),
      runProviderNow,
      getProviderHealth: () => ({ state: 'unavailable', failureCode: 'provider-settings-unavailable' })
    } as never)
    const payload = new Proxy({}, { getPrototypeOf() { throw new Error('secret') } })

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.runProviderNow)?.(payload)).resolves.toEqual({ state: 'failed', failureCode: 'provider-settings-unavailable' })
    expect(runProviderNow).not.toHaveBeenCalled()
  })

  it('redacts a repository failure rather than surfacing storage or URL details', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => { throw new Error('sqlite /private/calendar.sqlite https://secret.example.test/?credential=raw') },
      getEffectiveEventAsOf: () => undefined
    } as never, { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never)

    const result = await handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.queryMonth)?.({ month: '2026-08', asOf: '2026-08-04T00:00:00.000Z' })

    expect(result).toEqual({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })
    expect(JSON.stringify(result)).not.toMatch(/sqlite|https?:|credential|raw/i)
  })

  it('redacts an unexpected manual import service exception at the IPC bridge', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {
      preview: () => { throw new Error('raw body /private/bls.ics https://secret.example.test/?credential=raw') },
      import: () => { throw new Error('raw body /private/bls.ics https://secret.example.test/?credential=raw') }
    } as never)

    const preview = await handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs)?.({ body: 'invalid', truncated: false })
    const imported = await handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs)?.({ body: 'invalid', truncated: false })
    expect(preview).toEqual({ state: 'failed', failureCode: 'persistence-failed' })
    expect(imported).toEqual({ state: 'failed', failureCode: 'persistence-failed' })
    expect(JSON.stringify({ preview, imported })).not.toMatch(/body|private|https?:|credential|raw/i)
  })

  it('returns each complete manual ICS success variant with exactly its public fields', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {
      preview: () => ({
        state: 'ready', totalEvents: 313, supportedReleaseGroups: 46, generatedEvents: 115,
        unsupportedEvents: 198, insertedCount: 100, rescheduledCount: 10, unchangedCount: 5
      }),
      import: (input: { unchanged?: boolean }) => input.unchanged
        ? {
            state: 'unchanged', totalEvents: 313, supportedReleaseGroups: 46,
            generatedEvents: 115, unsupportedEvents: 198, unchangedCount: 115
          }
        : {
            state: 'imported', totalEvents: 313, supportedReleaseGroups: 46, generatedEvents: 115,
            unsupportedEvents: 198, insertedCount: 100, rescheduledCount: 10, unchangedCount: 5
          }
    } as never)

    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs)?.({})).resolves.toEqual({
      state: 'ready', totalEvents: 313, supportedReleaseGroups: 46, generatedEvents: 115,
      unsupportedEvents: 198, insertedCount: 100, rescheduledCount: 10, unchangedCount: 5
    })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs)?.({})).resolves.toEqual({
      state: 'imported', totalEvents: 313, supportedReleaseGroups: 46, generatedEvents: 115,
      unsupportedEvents: 198, insertedCount: 100, rescheduledCount: 10, unchangedCount: 5
    })
    await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs)?.({ unchanged: true })).resolves.toEqual({
      state: 'unchanged', totalEvents: 313, supportedReleaseGroups: 46,
      generatedEvents: 115, unsupportedEvents: 198, unchangedCount: 115
    })
  })

  it.each([
    { preview: { state: 'ready', totalEvents: 1.5, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, insertedCount: 1, rescheduledCount: 0, unchangedCount: 0 } },
    { preview: { state: 'ready', totalEvents: 1, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, insertedCount: -1, rescheduledCount: 0, unchangedCount: 0 } },
    { preview: { state: 'failed', failureCode: 'raw-error', body: 'raw ics' } },
    { preview: { state: 'imported', totalEvents: 1, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, insertedCount: 1, rescheduledCount: 0, unchangedCount: 0 } },
    { preview: { state: 'ready', totalEvents: 1, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, insertedCount: 1, rescheduledCount: 0, unchangedCount: 0, sourceUrl: 'https://secret.example.test/bls.ics', body: 'raw ics', evidenceHash: 'hash', rawRecordId: 'raw-id', credential: 'secret', error: 'raw error' } },
    { imported: { state: 'unknown', sourceUrl: 'https://secret.example.test/bls.ics' } },
    { imported: { state: 'ready', totalEvents: 1, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, insertedCount: 1, rescheduledCount: 0, unchangedCount: 0 } },
    { imported: { state: 'imported', totalEvents: 1, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, insertedCount: 1, rescheduledCount: 0, unchangedCount: Number.MAX_SAFE_INTEGER + 1 } },
    { imported: { state: 'failed', failureCode: 'database-error', evidenceHash: 'hash' } },
    { imported: { state: 'unchanged', totalEvents: 1, supportedReleaseGroups: 1, generatedEvents: 1, unsupportedEvents: 0, unchangedCount: 1, sourceUrl: 'https://secret.example.test/bls.ics' } }
  ])('redacts malformed or unknown manual ICS dependency results', async ({ preview, imported }) => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
      listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
    } as never, {
      preview: () => preview ?? { state: 'failed', failureCode: 'invalid-file' },
      import: () => imported ?? { state: 'failed', failureCode: 'invalid-file' }
    } as never)

    const result = preview
      ? await handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs)?.({})
      : await handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs)?.({})

    expect(result).toEqual({ state: 'failed', failureCode: 'persistence-failed' })
  })

  it.each(['invalid-file', 'unsupported-calendar', 'no-supported-events', 'persistence-failed'] as const)(
    'rebuilds the allowed manual ICS failure code %s',
    async (failureCode) => {
      const handlers = new Map<string, (payload: unknown) => unknown>()
      registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler), {
        listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined
      } as never, {
        preview: () => ({ state: 'failed', failureCode }),
        import: () => ({ state: 'failed', failureCode })
      } as never)

      await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.previewManualBlsIcs)?.({})).resolves.toEqual({ state: 'failed', failureCode })
      await expect(handlers.get(MACRO_ECONOMIC_CALENDAR_IPC_METHODS.importManualBlsIcs)?.({})).resolves.toEqual({ state: 'failed', failureCode })
    }
  )
})

/**
 * 码表国家列的**语言接线**（用户 2026-11-21：英文界面下国家还是中文）。
 *
 * 读口已经按 `locale` 取（日历线 `3d43318`），但 IPC 不传就永远走默认中文——这条钉住「传了要生效」：
 * 英文下 `countryName` 必须是两位大写代码且不含 CJK；不传时仍是中文名（向后兼容）。
 * **红证**：把 handler 里的 `localeOf(payload)` 改成 `'zh'`，第一条立即红。
 */
it('passes the interface language through to the code table read', async () => {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  upsertCalendarStandardRow(database, {
    countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10', scheduledDate: '2026-11-10',
    timePrecision: 'date' as const, status: 'published' as const, valuesJson: '{"actual":"3.7%"}',
    sourceProviderId: 'narwhal', sourceEventId: 'cpi-2026-10', parserVersion: 'v1',
    observedAt: '2026-11-10T00:00:00.000Z', firstSeenAt: '2026-11-10T00:00:00.000Z'
  })
  const handlers = new Map<string, (payload: unknown) => unknown>()
  registerMacroEconomicCalendarIpc((_productId, method, handler) => handlers.set(method, handler),
    { listEffectiveMonthAsOf: () => [], getEffectiveEventAsOf: () => undefined } as never,
    { preview: () => ({ state: 'failed', failureCode: 'invalid-file' }), import: () => ({ state: 'failed', failureCode: 'invalid-file' }) } as never,
    undefined, undefined, undefined, undefined, undefined, undefined, { database } as never)
  const handler = handlers.get(marketCalendarPublicPolicy.methods.queryCodeTable)!

  const en = await handler({ locale: 'en' }) as { state: string; rows: readonly { countryName: string | null }[] }
  expect(en.state).toBe('available')
  const enNames = en.rows.map((row) => row.countryName).filter((name): name is string => name !== null)
  expect(enNames.length).toBeGreaterThan(0)
  for (const name of enNames) expect(name).toMatch(/^[A-Z]{2}$/u)
  expect(enNames.join('')).not.toMatch(/[\u3400-\u9fff]/u)

  // 不传 locale：默认中文，老载荷行为不变。
  const zh = await handler({}) as { state: string; rows: readonly { countryName: string | null }[] }
  const zhNames = zh.rows.map((row) => row.countryName).filter((name): name is string => name !== null)
  expect(zhNames.some((name) => /[\u3400-\u9fff]/u.test(name))).toBe(true)
})
