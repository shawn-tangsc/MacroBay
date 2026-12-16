import { AgentChannelService } from './AgentChannelService'
import { AgentService } from './AgentService'
import { AgentSessionMessageService } from './AgentSessionMessageService'
import { AgentSessionEventService } from './AgentSessionEventService'
import { AgentSessionService } from './AgentSessionService'
import { AgentWorkspaceService } from './AgentWorkspaceService'
import type { AgentPlatformQueryAdapters, AgentPlatformStateStore } from './agentServiceTypes'

export type { AgentPlatformStateStore } from './agentServiceTypes'

export type AgentPlatformServices = ReturnType<typeof createAgentPlatformServices>

export function createAgentPlatformServices(
  store: AgentPlatformStateStore,
  options: {
    queries?: AgentPlatformQueryAdapters
  } = {}
) {
  return {
    state: store,
    agents: new AgentService(store, options.queries),
    sessions: new AgentSessionService(store, options.queries),
    messages: new AgentSessionMessageService(store, options.queries),
    sessionEvents: new AgentSessionEventService(store, options.queries ?? {}),
    workspaces: new AgentWorkspaceService(store, options.queries),
    channels: new AgentChannelService(store, options.queries)
  }
}
