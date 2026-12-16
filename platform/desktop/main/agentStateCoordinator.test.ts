import { describe, expect, it, vi } from 'vitest'

import { createAgentStoreState } from '../../ai/agent-platform/store/agentStore'
import { createAgentStateCoordinator } from './agentStateCoordinator'

describe('agent state coordinator', () => {
  it('replaces state, runs beforePersist with previous/next state, and emits the synced state', async () => {
    let state = createAgentStoreState()
    const syncChannelsFromState = vi.fn()
    const emitStateChanged = vi.fn()
    const replaceState = vi.fn(async (nextState: typeof state) => {
      state = nextState
      return state
    })
    const coordinator = createAgentStateCoordinator({
      getState: async () => state,
      replaceState,
      syncChannelsFromState,
      emitStateChanged
    })
    const previousState = state
    const nextState = createAgentStoreState({ activeAgentId: 'agent-1' })
    const beforePersist = vi.fn()
    const persist = { activeSelectionRowOnly: true } as const

    const result = await coordinator.replaceState(nextState, { beforePersist, persist })

    expect(result).toBe(nextState)
    expect(beforePersist).toHaveBeenCalledWith(previousState, nextState)
    expect(replaceState).toHaveBeenCalledWith(nextState, persist)
    expect(syncChannelsFromState).toHaveBeenCalledWith(nextState)
    expect(emitStateChanged).toHaveBeenCalledWith(nextState)
  })

  it('syncAfterMutation uses the current state as the next state and the given state as previous', async () => {
    let state = createAgentStoreState()
    const syncChannelsFromState = vi.fn()
    const emitStateChanged = vi.fn()
    const replaceState = vi.fn(async (nextState: typeof state) => {
      state = nextState
      return state
    })
    const coordinator = createAgentStateCoordinator({
      getState: async () => state,
      replaceState,
      syncChannelsFromState,
      emitStateChanged
    })
    const previousState = state
    const currentState = createAgentStoreState({ activeAgentId: 'agent-2' })
    state = currentState

    const result = await coordinator.syncAfterMutation(previousState)

    expect(result).toBe(currentState)
    expect(replaceState).toHaveBeenCalledWith(currentState, undefined)
    expect(syncChannelsFromState).toHaveBeenCalledWith(currentState)
    expect(emitStateChanged).toHaveBeenCalledWith(currentState)
  })
})
