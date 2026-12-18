import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  emitCalendarStreamLine,
  emitEventLandings,
  notifyCalendarRefreshFailure,
  registerCalendarNotifyPort,
  registerEventLandedPort,
  registerPolicyPathLinkPort,
  registerStreamLinePort,
  requirePolicyPathLinkPort,
  resetCalendarPortsForTest
} from './calendarPorts'

afterEach(() => {
  resetCalendarPortsForTest()
  vi.restoreAllMocks()
})

describe('event-watch calendar ports', () => {
  it('required PolicyPathLinkPort throws a named error when unbound', () => {
    expect(() => requirePolicyPathLinkPort()).toThrow('policy-path-link-port-unregistered')
  })

  it('throws once a PolicyPathLinkPort is bound', () => {
    const recordSchedule = vi.fn()
    const recordDecision = vi.fn()
    const facts = { recordSchedule, recordDecision }
    registerPolicyPathLinkPort({ stores: () => ({ policyFacts: facts, policyObservations: {}, policyMarketLinks: {} }) })
    expect(() => requirePolicyPathLinkPort()).not.toThrow()
    facts.recordSchedule({ meetingDate: '2026-09-16', hasProjectionMaterials: true, detectedAt: '2026-09-16T18:00:00.000Z' })
    expect(recordSchedule).toHaveBeenCalledOnce()
    facts.recordDecision({ meetingDate: '2026-09-16', targetRange: { lowerPercent: 3.5, upperPercent: 3.75 }, statementUrl: 'https://example.invalid', detectedAt: '2026-09-16T18:00:00.000Z' })
    expect(recordDecision).toHaveBeenCalledOnce()
  })

  it('side-effect ports log a named event and skip when unbound', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const notice = { providerId: '0xRouter', date: '2026-12-18', generation: 0 }
    await expect(notifyCalendarRefreshFailure(notice, '2026-12-18T00:00:00.000Z')).resolves.toBeUndefined()
    expect(emitEventLandings([], new Map())).toBeUndefined()
    emitCalendarStreamLine({ sourceId: 'macro-calendar-bea', outcome: 'completed', added: 1 })
    const events = warn.mock.calls.map((call) => String(call[0]))
    expect(events).toContain('calendar-notify-port-unregistered')
    expect(events).toContain('event-landed-port-unregistered')
    expect(events).toContain('stream-line-port-unregistered')
  })

  it('forwards to bound side-effect ports', async () => {
    const refreshFailed = vi.fn()
    const landings = vi.fn()
    const collectionLine = vi.fn()
    registerCalendarNotifyPort({ refreshFailed })
    registerEventLandedPort({ landed: ({ landings: input, announced }) => landings(input, announced) })
    registerStreamLinePort({ collectionLine })
    const notice = { providerId: '0xRouter', failureCode: 'response-unavailable', date: '2026-12-18', generation: 1 }
    await notifyCalendarRefreshFailure(notice, '2026-12-18T00:00:00.000Z')
    expect(refreshFailed).toHaveBeenCalledWith(notice, '2026-12-18T00:00:00.000Z')
    const map = new Map<string, true>()
    emitEventLandings([], map)
    expect(landings).toHaveBeenCalledWith([], map)
    emitCalendarStreamLine({ sourceId: '0xrouter-financial-events', outcome: 'skipped', reasonCode: 'provider-disabled' })
    expect(collectionLine).toHaveBeenCalledWith({ sourceId: '0xrouter-financial-events', outcome: 'skipped', reasonCode: 'provider-disabled' })
  })
})
