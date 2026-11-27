import { describe, expect, it, vi } from 'vitest'

import { createMacroCalendarWriteActions } from './macroCalendarWriteActions'

const manualBlsIcs = {
  preview: () => ({ state: 'failed', failureCode: 'invalid-file' }),
  import: () => ({ state: 'failed', failureCode: 'invalid-file' })
} as never

function actions(overrides: Parameters<typeof createMacroCalendarWriteActions>[0] = { manualBlsIcs }) {
  return createMacroCalendarWriteActions(overrides)
}

describe('BLS manual entries while the official source is unavailable', () => {
  /**
   * 入口保留、请求不发：留一个点了必然失败的按钮，就是把「8 次失败」换成「每次点击都失败」；
   * 返回假的成功更糟。恢复时只改 `blsOfficialCalendarAvailability` 一处。
   */
  it('answers "unavailable" without calling the network or the parser', async () => {
    const refresh = vi.fn(async () => ({ state: 'updated' as const }))
    const schedule = vi.fn(async () => ({ state: 'unavailable' as const }))
    const write = actions({ manualBlsIcs, blsEmploymentRefresh: refresh as never, blsEmploymentSchedule: schedule as never })

    await expect(write.refreshBlsEmployment({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M10', confirmed: true })).resolves.toEqual({ state: 'unavailable' })
    await expect(write.syncBlsSchedule({ year: '2026' })).resolves.toEqual({ state: 'unavailable' })
    expect(refresh).not.toHaveBeenCalled()
    expect(schedule).not.toHaveBeenCalled()
  })
})

describe('macro calendar release time actions', () => {
  it('applies a saved release time to the synchronous cache', async () => {
    const saved = {
      eventKey: 'US.CPI.RELEASE.2026-M09',
      scheduledAt: '2026-09-10T12:30:00.000Z',
      scheduledDate: '2026-09-10',
      updatedAt: '2026-09-01T00:00:00.000Z'
    }
    const apply = vi.fn()
    const write = actions({
      manualBlsIcs,
      connection: {
        releaseTimeOverrideStore: { set: async () => saved, clear: async () => true } as never,
        releaseTimeOverrides: { apply, remove: vi.fn() } as never
      }
    })

    await expect(
      write.setReleaseTime({
        eventKey: saved.eventKey,
        scheduledAt: saved.scheduledAt,
        scheduledDate: saved.scheduledDate
      })
    ).resolves.toEqual({
      state: 'saved',
      scheduledAt: saved.scheduledAt,
      scheduledDate: saved.scheduledDate
    })
    expect(apply).toHaveBeenCalledWith(saved)
  })

  it('reports a rejected pair instead of throwing', async () => {
    const write = actions({
      manualBlsIcs,
      connection: {
        releaseTimeOverrideStore: { set: async () => undefined, clear: async () => true } as never
      }
    })

    await expect(
      write.setReleaseTime({
        eventKey: 'US.CPI.RELEASE.2026-M09',
        scheduledAt: '2026-09-10T12:30:00.000Z',
        scheduledDate: '2026-09-10'
      })
    ).resolves.toEqual({ state: 'rejected' })

    await expect(
      write.setReleaseTime({ eventKey: 'x', scheduledAt: 'not-an-instant', scheduledDate: '2026-09-10' })
    ).resolves.toEqual({ state: 'rejected' })
  })

  it('removes the cache entry only when the store actually cleared one', async () => {
    const remove = vi.fn()
    const clear = vi.fn(async () => false)
    const write = actions({
      manualBlsIcs,
      connection: {
        releaseTimeOverrideStore: { set: async () => undefined, clear } as never,
        releaseTimeOverrides: { apply: vi.fn(), remove } as never
      }
    })

    await expect(write.clearReleaseTime({ eventKey: 'US.CPI.RELEASE.2026-M09' })).resolves.toEqual({
      state: 'cleared'
    })
    expect(clear).toHaveBeenCalledWith('US.CPI.RELEASE.2026-M09')
    expect(remove).not.toHaveBeenCalled()

    clear.mockResolvedValueOnce(true)
    await write.clearReleaseTime({ eventKey: 'US.CPI.RELEASE.2026-M09' })
    expect(remove).toHaveBeenCalledWith('US.CPI.RELEASE.2026-M09')
  })
})

describe('macro calendar provider actions', () => {
  const provider = {
    providerId: 'macro-calendar-fed' as const,
    enabled: true,
    scheduleHealth: 'healthy' as const,
    consecutiveFailures: 0
  }

  it('returns the sanitized saved provider result', async () => {
    const write = actions({
      manualBlsIcs,
      providerSettings: { saveProfile: async () => ({ state: 'saved', provider }) } as never
    })

    await expect(
      write.saveProviderProfile({ providerId: 'macro-calendar-fed', enabled: true })
    ).resolves.toEqual({ state: 'saved', provider })
  })

  it('turns a throwing provider service into its failure shape instead of raising', async () => {
    const write = actions({
      manualBlsIcs,
      providerSettings: {
        saveProfile: async () => {
          throw new Error('boom')
        },
        runProviderNow: async () => {
          throw new Error('boom')
        }
      } as never,
      connection: {
        testProviderConnection: async () => {
          throw new Error('boom')
        }
      }
    })

    await expect(
      write.saveProviderProfile({ providerId: 'macro-calendar-fed', enabled: true })
    ).resolves.toEqual({ state: 'failed', failureCode: 'provider-settings-unavailable' })
    await expect(write.runProviderNow({ providerId: 'macro-calendar-fed' })).resolves.toEqual({
      state: 'failed',
      failureCode: 'provider-settings-unavailable'
    })
    await expect(write.testProviderConnection({ providerId: 'macro-calendar-fed' })).resolves.toEqual({
      state: 'failed',
      failureCode: 'response-unavailable'
    })
  })

  it('rejects a provider id outside the settings contract', async () => {
    const write = actions({ manualBlsIcs })

    await expect(write.runProviderNow({ providerId: 'macro-calendar-bls' })).resolves.toEqual({
      state: 'failed',
      failureCode: 'provider-settings-unavailable'
    })
  })
})

describe('macro calendar refresh actions', () => {
  it('seals a throwing refresh into the unavailable state', async () => {
    const write = actions({
      manualBlsIcs,
      blsEmploymentRefresh: {
        refresh: async () => {
          throw new Error('boom')
        }
      } as never,
      fedFomcRefresh: {
        refresh: async () => {
          throw new Error('boom')
        }
      } as never,
      blsEmploymentSchedule: {
        sync: async () => {
          throw new Error('boom')
        }
      } as never
    })

    await expect(
      write.refreshBlsEmployment({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09', confirmed: true })
    ).resolves.toEqual({ state: 'unavailable' })
    await expect(
      write.refreshFedFomc({ eventKey: 'US.FOMC.2026-09-16', confirmed: true })
    ).resolves.toEqual({ state: 'unavailable' })
    await expect(write.syncBlsSchedule({ year: '2026' })).resolves.toEqual({ state: 'unavailable' })
  })

  it('rejects a model-supplied confirmation that is not the typed literal', async () => {
    const refresh = vi.fn(async () => ({ state: 'updated' }))
    const write = actions({ manualBlsIcs, blsEmploymentRefresh: { refresh } as never })

    await expect(
      write.refreshBlsEmployment({ eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09', confirmed: false })
    ).resolves.toEqual({ state: 'unavailable' })
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('macro calendar manual value actions', () => {
  const identity = { countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09' }
  const valueKey = 'US|CORE_CPI|2026-M09'

  function valueConnection(seed: readonly import('./macroCalendarValueOverrideStore').MacroCalendarValueOverride[] = []) {
    let rows = [...seed]
    const store = {
      list: async () => [...rows],
      get: async (key: string) => rows.find((row) => row.valueKey === key),
      set: async (input: { valueKey: string; consensus?: string; actual?: string; updatedAt: string }) => {
        const override = { valueKey: input.valueKey, ...(input.consensus === undefined ? {} : { consensus: { displayValue: input.consensus } }), ...(input.actual === undefined ? {} : { actual: { displayValue: input.actual } }), updatedAt: input.updatedAt }
        rows = [...rows.filter((row) => row.valueKey !== input.valueKey), override]
        return { state: 'saved' as const, override }
      },
      clear: async (key: string) => {
        const before = rows.length
        rows = rows.filter((row) => row.valueKey !== key)
        return rows.length !== before
      }
    }
    return { store, apply: vi.fn(), remove: vi.fn(), rows: () => rows }
  }

  it('composes the value key on the server and tells the synchronous view about what it stored', async () => {
    const connection = valueConnection()
    const write = actions({ manualBlsIcs, connection: { valueOverrideStore: connection.store as never, valueOverrides: { get: () => undefined, refresh: async () => true, apply: connection.apply, remove: connection.remove } } })

    await expect(write.setManualValue({ ...identity, actual: '3.5', consensus: '3.4' })).resolves.toEqual({ state: 'saved' })
    // 落库的是三段组，分隔符不上线，键里没有 provider / locale / 排期日。
    expect(connection.rows().map(row => row.valueKey)).toEqual([valueKey])
    expect(connection.apply).toHaveBeenCalledOnce()
  })

  it('rejects a payload without a complete identity instead of guessing a key', async () => {
    const connection = valueConnection()
    const write = actions({ manualBlsIcs, connection: { valueOverrideStore: connection.store as never, valueOverrides: { get: () => undefined, refresh: async () => true, apply: connection.apply, remove: connection.remove } } })

    for (const bad of [
      { countryCode: 'US', metricKey: 'CORE_CPI', actual: '3.5' },
      { countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: '3.5', extra: 'x' },
      { countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: 3.5 },
      { countryCode: 'US', metricKey: 'CORE|CPI', periodKey: '2026-M09', actual: '3.5' },
      { countryCode: '', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: '3.5' },
      { countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', consensus: null }
    ]) {
      await expect(write.setManualValue(bad), JSON.stringify(bad)).resolves.toEqual({ state: 'rejected' })
    }
    expect(connection.rows()).toEqual([])
    expect(connection.apply).not.toHaveBeenCalled()
  })

  it('says "rejected" when the store refuses the text, rather than pretending it saved', async () => {
    const refusing = { set: async () => ({ state: 'rejected' as const }), list: async () => [], get: async () => undefined, clear: async () => false }
    const write = actions({ manualBlsIcs, connection: { valueOverrideStore: refusing as never, valueOverrides: { get: () => undefined, refresh: async () => true, apply: vi.fn(), remove: vi.fn() } } })

    await expect(write.setManualValue({ ...identity, actual: '$3.5' })).resolves.toEqual({ state: 'rejected' })
  })

  it('writes nothing at all when the calendar was assembled without this store', async () => {
    const write = actions({ manualBlsIcs })
    await expect(write.setManualValue({ ...identity, actual: '3.5' })).resolves.toEqual({ state: 'rejected' })
    await expect(write.clearManualValue(identity)).resolves.toEqual({ state: 'rejected' })
  })

  it('treats clearing an event nobody edited as cleared, and forgets a value it did hold', async () => {
    const connection = valueConnection([{ valueKey, actual: { displayValue: '3.5' }, updatedAt: '2026-11-28T04:10:00.000Z' }])
    const write = actions({ manualBlsIcs, connection: { valueOverrideStore: connection.store as never, valueOverrides: { get: () => undefined, refresh: async () => true, apply: connection.apply, remove: connection.remove } } })

    await expect(write.clearManualValue(identity)).resolves.toEqual({ state: 'cleared' })
    expect(connection.remove).toHaveBeenCalledWith(valueKey)
    await expect(write.clearManualValue({ ...identity, periodKey: '2026-M10' })).resolves.toEqual({ state: 'cleared' })
  })

  it('accepts a clear only when it names all three segments', async () => {
    const connection = valueConnection([{ valueKey, actual: { displayValue: '3.5' }, updatedAt: '2026-11-28T04:10:00.000Z' }])
    const write = actions({ manualBlsIcs, connection: { valueOverrideStore: connection.store as never, valueOverrides: { get: () => undefined, refresh: async () => true, apply: connection.apply, remove: connection.remove } } })

    await expect(write.clearManualValue({ countryCode: 'US', metricKey: 'CORE_CPI' })).resolves.toEqual({ state: 'rejected' })
    expect(connection.rows()).toHaveLength(1)
  })
})
