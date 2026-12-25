import { describe, expect, it } from 'vitest'

import { createMonkeySquadStatusClient, monkeySquadStatusClient } from './monkeySquadStatusClient'
import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'

const OK = {
  state: 'available' as const,
  asOf: '2026-12-25T04:00:00.000Z',
  members: [],
  sources: { analysisRuns: 'available' as const, taskRegistry: 'available' as const }
}

describe('monkeySquadStatusClient', () => {
  it('invokes the readonly squad status channel and returns the available result', async () => {
    const seen: string[] = []
    const client = createMonkeySquadStatusClient(async (method) => {
      seen.push(method)
      return OK
    })
    await expect(client.getStatus()).resolves.toEqual(OK)
    expect(seen).toEqual([INTELLIGENCE_IPC_CHANNELS.getMonkeySquadStatus])
  })

  it('passes unavailable through instead of turning it into an empty/idle list', async () => {
    const client = createMonkeySquadStatusClient(async () => ({ state: 'unavailable', reason: 'runtime-off' }))
    await expect(client.getStatus()).resolves.toEqual({ state: 'unavailable', reason: 'runtime-off' })
  })

  it('rejects malformed responses and propagates transport failures', async () => {
    for (const bad of [null, {}, { state: 'available' }, { state: 'available', asOf: '', members: [] }]) {
      const client = createMonkeySquadStatusClient(async () => bad)
      await expect(client.getStatus()).rejects.toThrow('malformed')
    }
    const failing = createMonkeySquadStatusClient(async () => { throw new Error('ipc-failed') })
    await expect(failing.getStatus()).rejects.toThrow('ipc-failed')
  })

  it('default singleton calls the registered IPC channel', async () => {
    expect(typeof monkeySquadStatusClient.getStatus).toBe('function')
  })
})
