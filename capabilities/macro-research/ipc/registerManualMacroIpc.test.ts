import { describe, expect, it } from 'vitest'

import type { ProductIpcHandler, ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { MANUAL_MACRO_IPC_METHODS } from '../contracts/manualMacroIpc'
import { configureMacroResearchIpc } from './configureMacroResearchIpc'

describe('manual macro IPC self-registration', () => {
  it('registers the three manual macro methods from ports.ipc.register and forwards to manualMacroReads', async () => {
    const handlers = new Map<string, ProductIpcHandler>()
    const register: ProductIpcRegistrar = (productId, method, handler) => {
      handlers.set(`${productId}:${method}`, handler)
    }
    const calls: string[] = []
    configureMacroResearchIpc({
      productId: 'fixture-product',
      dataDir: '/tmp/macro-research-ipc-test',
      ipc: { register },
      manualMacroReads: {
        start: async () => { calls.push('start'); return { eventGroupId: 'g', queued: true } },
        state: async () => { calls.push('state'); return { busy: false, pushableRunId: null } },
        push: async () => { calls.push('push'); return { runId: 'r', receipt: {} } }
      }
    })
    for (const method of Object.values(MANUAL_MACRO_IPC_METHODS)) {
      expect(handlers.has(`fixture-product:${method}`), method).toBe(true)
    }
    await handlers.get(`fixture-product:${MANUAL_MACRO_IPC_METHODS.startManualMacroRead}`)!(undefined)
    await handlers.get(`fixture-product:${MANUAL_MACRO_IPC_METHODS.getManualMacroState}`)!(undefined)
    await handlers.get(`fixture-product:${MANUAL_MACRO_IPC_METHODS.pushManualMacroConclusion}`)!(undefined)
    expect(calls).toEqual(['start', 'state', 'push'])
  })
})
