import type { AgentStoreState } from '../../ai/agent-platform/store/agentStore'
import type { AgentPersistentWriteOptions } from '../../ai/agent-platform/store/agentPersistentStore'

type AgentStateCoordinatorDependencies = {
  getState: () => Promise<AgentStoreState>
  replaceState: (state: AgentStoreState, options?: AgentPersistentWriteOptions) => Promise<AgentStoreState>
  syncChannelsFromState: (state: AgentStoreState) => Promise<unknown> | void
  emitStateChanged: (state: AgentStoreState) => void
}

export type ReplaceAgentStateOptions = {
  previousState?: AgentStoreState
  persist?: AgentPersistentWriteOptions
  beforePersist?: (previousState: AgentStoreState, nextState: AgentStoreState) => Promise<void> | void
}

export function createAgentStateCoordinator(deps: AgentStateCoordinatorDependencies) {
  async function replaceState(
    state: AgentStoreState,
    options: ReplaceAgentStateOptions = {}
  ): Promise<AgentStoreState> {
    const previousState = options.previousState ?? (await deps.getState())
    await options.beforePersist?.(previousState, state)
    const nextState = await deps.replaceState(state, options.persist)
    void deps.syncChannelsFromState(nextState)
    deps.emitStateChanged(nextState)
    return nextState
  }

  async function syncAfterMutation(previousState: AgentStoreState): Promise<AgentStoreState> {
    return replaceState(await deps.getState(), { previousState })
  }

  return {
    replaceState,
    syncAfterMutation
  }
}
