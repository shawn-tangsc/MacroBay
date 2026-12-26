import { describe, expect, it, vi } from 'vitest'

import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'

import { createAgentTurnPortForRoles } from './agentTurnRegistration'

describe('agent turn registration by role table', () => {
  it('maps actorId through the injected role rows and passes the role key to the runtime', async () => {
    const resolveRuntime = vi.fn(async () => ({
      botId: 'zodiac-rat-bot',
      port: {
        startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh-part-1' })),
        invoke: vi.fn(async () => ({
          runId: 'run-1',
          mode: 'terminal' as const,
          fieldNames: [] as readonly string[],
          replayed: false,
          outcome: { state: 'completed' as const, runId: 'run-1', text: 'ok' }
        }))
      } as unknown as InvocationPort
    }))
    const port = createAgentTurnPortForRoles(
      [{ agentId: 'zodiac-rat', roleKey: 'market-state' }],
      { resolveRuntime }
    )

    const result = await port.run({ actorId: 'zodiac-rat', workKey: 'run:1', goal: 'g' })

    expect(resolveRuntime).toHaveBeenCalledWith('market-state')
    expect(result.text).toBe('ok')
  })
})
