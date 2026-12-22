import { describe, expect, it } from 'vitest'

import { settingsHubEntryFromShellNavigation } from './settingsHubEntry'

describe('settings hub navigation entries', () => {
  it('maps known product menu ids to settings-hub entries', () => {
    expect(settingsHubEntryFromShellNavigation({ productId: 'crypto', menuId: 'sources' })).toBe('sources')
    expect(settingsHubEntryFromShellNavigation({ productId: 'crypto', menuId: 'runLog' })).toBe('runLog')
    expect(settingsHubEntryFromShellNavigation({ productId: 'crypto', menuId: 'briefing' })).toBe('module:briefing')
    expect(settingsHubEntryFromShellNavigation({ productId: 'crypto', menuId: 'processing' })).toBe('module:intelligence')
  })

  it('ignores another product and unknown menus instead of guessing a default screen', () => {
    expect(settingsHubEntryFromShellNavigation({ productId: 'other', menuId: 'sources' })).toBeUndefined()
    expect(settingsHubEntryFromShellNavigation({ productId: 'crypto', menuId: 'nope' })).toBeUndefined()
    expect(settingsHubEntryFromShellNavigation(undefined)).toBeUndefined()
  })
})
