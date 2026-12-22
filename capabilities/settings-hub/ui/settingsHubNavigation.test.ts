import { afterEach, describe, expect, it, vi } from 'vitest'

import { openSettingsHub, registerSettingsHubHost } from './settingsHubNavigation'

const request = {
  entry: 'module:retrospect',
  settingId: 'exchange-connections',
  focusTarget: 'connection-1'
} as const

const unregisters: Array<() => void> = []

afterEach(() => {
  while (unregisters.length > 0) unregisters.pop()?.()
})

describe('settings-hub navigation', () => {
  it('returns false and has no effect when no host is registered', () => {
    expect(() => openSettingsHub(request)).not.toThrow()
    expect(openSettingsHub(request)).toBe(false)
    expect(request).toEqual({
      entry: 'module:retrospect',
      settingId: 'exchange-connections',
      focusTarget: 'connection-1'
    })
  })

  it('hands the request to the registered host and returns its acceptance', () => {
    const accepted = vi.fn(() => true)
    const rejected = vi.fn(() => false)
    unregisters.push(registerSettingsHubHost(accepted))
    expect(openSettingsHub(request)).toBe(true)
    expect(accepted).toHaveBeenCalledTimes(1)
    expect(accepted).toHaveBeenCalledWith(request)

    unregisters.push(registerSettingsHubHost(rejected))
    expect(openSettingsHub(request)).toBe(false)
    expect(rejected).toHaveBeenCalledTimes(1)
    expect(accepted).toHaveBeenCalledTimes(1)
  })

  it('returns false again after the host unregisters', () => {
    const host = vi.fn(() => true)
    const unregister = registerSettingsHubHost(host)
    expect(openSettingsHub(request)).toBe(true)
    unregister()
    expect(openSettingsHub(request)).toBe(false)
    expect(host).toHaveBeenCalledTimes(1)
  })

  it('keeps only the current host and does not revive an earlier one after unregistering', () => {
    const first = vi.fn(() => true)
    const second = vi.fn(() => true)
    const unregisterFirst = registerSettingsHubHost(first)
    const unregisterSecond = registerSettingsHubHost(second)
    unregisterFirst()
    expect(openSettingsHub(request)).toBe(true)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()

    unregisterSecond()
    expect(openSettingsHub(request)).toBe(false)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('returns false instead of throwing when the host fails', () => {
    unregisters.push(registerSettingsHubHost(() => { throw new Error('host failed') }))
    expect(() => openSettingsHub(request)).not.toThrow()
    expect(openSettingsHub(request)).toBe(false)
  })
})
