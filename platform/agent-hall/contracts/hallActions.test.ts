import { afterEach, describe, expect, it } from 'vitest'

import {
  currentHallActionProvider,
  registerHallActionProvider,
  resetHallActionProviderForTests,
  type HallActionProvider
} from './hallActions'

afterEach(() => {
  resetHallActionProviderForTests()
})

describe('agent-hall action provider port', () => {
  it('has no provider until one is registered (empty slot, no fake button)', () => {
    expect(currentHallActionProvider()).toBeUndefined()
  })

  it('registers exactly once and exposes the provider as given', () => {
    const provider: HallActionProvider = {
      list: () => [],
      run: async () => {}
    }
    registerHallActionProvider(provider)
    expect(currentHallActionProvider()).toBe(provider)
    expect(() => registerHallActionProvider(provider)).toThrow('agent-hall: action provider already registered')
  })
})
