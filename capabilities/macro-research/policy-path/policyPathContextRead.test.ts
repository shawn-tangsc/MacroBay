import { describe, expect, it } from 'vitest'

import type { PolicyPathReading } from './policyPathQueryService'
import { createPolicyPathContextRead } from './policyPathContextRead'

const reading = { meetingDate: '2026-11-04', daysUntilMeeting: 21 } as unknown as PolicyPathReading

describe('createPolicyPathContextRead', () => {
  it('returns the reading when the source is enabled and a meeting exists', async () => {
    const read = createPolicyPathContextRead({ query: { read: () => reading }, isSourceEnabled: async () => true })
    await expect(read({ asOf: '2026-10-14T00:00:00.000Z' })).resolves.toEqual({ state: 'available', reading })
  })

  it('answers disabled when the reader turned the source off', async () => {
    const read = createPolicyPathContextRead({ query: { read: () => reading }, isSourceEnabled: async () => false })
    await expect(read({ asOf: '2026-10-14T00:00:00.000Z' })).resolves.toEqual({ state: 'disabled' })
  })

  it('answers unavailable when no reading exists or the query throws', async () => {
    const missing = createPolicyPathContextRead({ query: { read: () => undefined }, isSourceEnabled: async () => true })
    await expect(missing({ asOf: '2026-10-14T00:00:00.000Z' })).resolves.toEqual({ state: 'unavailable' })
    const failing = createPolicyPathContextRead({ query: { read: () => { throw new Error('read-failed') } }, isSourceEnabled: async () => true })
    await expect(failing({ asOf: '2026-10-14T00:00:00.000Z' })).resolves.toEqual({ state: 'unavailable' })
  })
})
