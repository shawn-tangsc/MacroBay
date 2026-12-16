import type { AgentPermissionMode } from './agentPermissionMode'
import type { AgentType, UniqueModelId } from './agentType'

export const agentEffortLevels = ['off', 'low', 'high', 'max'] as const
export type AgentEffort = (typeof agentEffortLevels)[number]

export const agentSchedulerTypes = ['cron', 'interval', 'one-time'] as const
export type AgentSchedulerType = (typeof agentSchedulerTypes)[number]

export type AgentConfiguration = {
  avatar?: string
  slash_commands?: string[]
  permission_mode?: AgentPermissionMode
  effort?: AgentEffort
  max_turns?: number
  env_vars?: Record<string, string>
  soul_enabled?: boolean
  bootstrap_completed?: boolean
  scheduler_enabled?: boolean
  scheduler_type?: AgentSchedulerType
  scheduler_cron?: string
  scheduler_interval?: number
  scheduler_one_time_delay?: number
  scheduler_last_run?: string
  heartbeat_enabled?: boolean
  heartbeat_interval?: number
  /**
   * true = 这个 agent 的 prompt 类 builtin（WebSearch/WebFetch/Bash…）默认不预授权，
   * 只有会话显式传 allowedTools 时才放行；缺省 false，保持历史行为。
   */
  requireSessionToolAllowlist?: boolean
} & Record<string, unknown>

export type AgentBase = {
  name: string
  description?: string
  instructions?: string
  model: UniqueModelId
  planModel?: UniqueModelId
  smallModel?: UniqueModelId
  mcps?: string[]
  disabledTools?: string[]
  configuration?: AgentConfiguration
}

export type AgentEntity = Omit<AgentBase, 'model'> & {
  id: string
  type: AgentType
  createdAt: string
  updatedAt: string
  orderKey: string
  model: UniqueModelId | null
  modelName: string | null
}
