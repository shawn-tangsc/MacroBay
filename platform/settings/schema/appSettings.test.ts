import { describe, expect, it } from 'vitest'

import {
  createDefaultAppSettings,
  normalizeAgentWindowSettings,
  normalizeMainWindowSettings,
  fallbackTimeZone,
  isTimeZoneSetting,
  normalizeAppSettings,
  systemTimeZoneSetting,
  timeZoneIdPattern,
  type AppSettings
} from './appSettings'

describe('time zone preference', () => {
  it('follows the system time zone by default instead of pinning one', () => {
    expect(createDefaultAppSettings().timeZone).toBe(systemTimeZoneSetting)
    expect(isTimeZoneSetting(systemTimeZoneSetting)).toBe(true)
  })

  it('accepts any time zone the runtime can actually format', () => {
    for (const timeZone of ['UTC', 'Asia/Shanghai', 'America/Argentina/ComodRivadavia', 'Etc/GMT+8']) {
      expect(isTimeZoneSetting(timeZone), timeZone).toBe(true)
      expect(timeZoneIdPattern.test(timeZone), timeZone).toBe(true)
    }
    // The longest legal IANA id must not be cut by a shorter width limit than the pattern allows.
    expect('America/Argentina/ComodRivadavia'.length).toBeLessThanOrEqual(64)
  })

  it('refuses a value that is not a time zone', () => {
    expect(isTimeZoneSetting('Mars/Olympus')).toBe(false)
    expect(isTimeZoneSetting('')).toBe(false)
    expect(isTimeZoneSetting('x'.repeat(65))).toBe(false)
    expect(isTimeZoneSetting('Asia/Shanghai;rm -rf')).toBe(false)
    expect(isTimeZoneSetting(undefined)).toBe(false)
    expect(isTimeZoneSetting(42)).toBe(false)
  })

  it('keeps a stored time zone and repairs a stored value that is not one', () => {
    const stored = { ...createDefaultAppSettings(), timeZone: 'Asia/Tokyo' } as AppSettings
    expect(normalizeAppSettings(stored).timeZone).toBe('Asia/Tokyo')

    const broken = { ...createDefaultAppSettings(), timeZone: 'Mars/Olympus' }
    expect(normalizeAppSettings(broken).timeZone).toBe(systemTimeZoneSetting)
  })

  it('keeps the UTC fallback named once so no consumer invents its own', () => {
    expect(fallbackTimeZone).toBe('UTC')
    expect(isTimeZoneSetting(fallbackTimeZone)).toBe(true)
  })
})

describe('agent window placement settings', () => {
  it('defaults to no saved placement', () => {
    expect(createDefaultAppSettings().agentWindow).toEqual({ placement: null })
  })

  it('keeps a valid placement and falls back to null for a broken one', () => {
    const stored = {
      ...createDefaultAppSettings(),
      agentWindow: { placement: { x: 10.4, y: 20.6, width: 1000, height: 700, maximized: true } }
    }
    expect(normalizeAppSettings(stored).agentWindow).toEqual({
      placement: { x: 10, y: 21, width: 1000, height: 700, maximized: true }
    })
    for (const broken of [
      null,
      {},
      { placement: 'x' },
      { placement: { x: 0, y: 0, width: 0, height: 700, maximized: false } },
      { placement: { x: Infinity, y: 0, width: 1000, height: 700, maximized: false } },
      { placement: { x: '0', y: 0, width: 1000, height: 700, maximized: false } }
    ]) {
      expect(normalizeAppSettings({ ...createDefaultAppSettings(), agentWindow: broken }).agentWindow).toEqual({
        placement: null
      })
    }
  })

  it('keeps other fields of the same settings group when placement is normalized', () => {
    const current = {
      placement: null,
      futureField: { keep: true }
    } as unknown as Parameters<typeof normalizeAgentWindowSettings>[1]
    expect(
      normalizeAgentWindowSettings(
        { placement: { x: 1, y: 2, width: 1000, height: 700, maximized: false } },
        current
      )
    ).toMatchObject({ futureField: { keep: true } })
    expect(normalizeAgentWindowSettings({ placement: 'broken' }, current)).toMatchObject({
      futureField: { keep: true },
      placement: null
    })
  })
})

describe('main window placement settings', () => {
  it('defaults to no saved placement and keeps a valid one', () => {
    expect(createDefaultAppSettings().mainWindow).toEqual({ placement: null })
    expect(
      normalizeMainWindowSettings({ placement: { x: 1.2, y: 2.8, width: 1280, height: 820, maximized: false } })
    ).toEqual({ placement: { x: 1, y: 3, width: 1280, height: 820, maximized: false } })
    expect(normalizeMainWindowSettings({ placement: { x: 0, y: 0, width: -1, height: 820 } })).toEqual({
      placement: null
    })
    expect(
      normalizeMainWindowSettings({ placement: { x: 0, y: 0, width: 1280, height: 820, maximized: true, displayId: 7 } })
    ).toEqual({ placement: { x: 0, y: 0, width: 1280, height: 820, maximized: true, displayId: 7 } })
  })
})
