import { describe, expect, it } from 'vitest'

import { contentCheckSlotsFromContributions } from './contentChecks'

describe('contentCheckSlotsFromContributions', () => {
  it('collects the declared slots and skips contributions without one', () => {
    const slot = () => [{ rule: 'demo-rule', detail: 'detail' }]
    const checks = contentCheckSlotsFromContributions([
      { slots: {} },
      { slots: { contentChecks: slot } }
    ])
    expect(checks).toHaveLength(1)
    expect(checks[0]).toBe(slot)
  })
})
