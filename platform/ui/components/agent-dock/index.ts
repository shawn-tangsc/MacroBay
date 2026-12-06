export { AgentDockHost } from './AgentDockHost'
export type { AgentDockHostProps } from './AgentDockHost'
export {
  getAgentDockSnapshot,
  registerAgentDockContent,
  resetAgentDockContentForTests,
  selectAgentDockContent,
  subscribeAgentDockContent
} from './agentDockRegistry'
export type { AgentDockContent } from './agentDockRegistry'
export { AGENT_DOCK_CLOSE_KEY, resolveAgentDockText, useAgentDockText } from './agentDockText'
