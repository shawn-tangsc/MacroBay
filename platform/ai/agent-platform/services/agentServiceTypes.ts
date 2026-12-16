import type { AgentEntity } from '../schemas/agentSchemas'
import type {
  AgentSessionMessagesListQuery,
  AgentSessionEntity,
  AgentSessionMessageEntity,
  ListAgentSessionsQuery
} from '../schemas/sessionSchemas'
import type { AgentChannelEntity, AgentChannelListQuery } from '../schemas/channelSchemas'
import type { AgentWorkspaceEntity } from '../schemas/workspaceSchemas'
import type { AgentStoreState } from '../store/agentStore'
import type { CursorPaginationResponse } from '../store/agentStore'
import type { AgentPersistentWriteOptions } from '../store/agentPersistentStore'
import type { TaskMutationAuditEntity } from '../runtime/tasks/taskAutomationContracts'

export type TaskAutomationMutation<T> = {
  state: AgentStoreState
  result: T
  audit: TaskMutationAuditEntity
}

export type TaskRunAdmissionMutation<T> = {
  state: AgentStoreState
  result: T
  audit: TaskMutationAuditEntity
  runLog: import('../schemas/taskSchemas').TaskRunLogEntity
}

export type TaskRunLogMutation<T> = {
  state: AgentStoreState
  result: T
  runLog: import('../schemas/taskSchemas').TaskRunLogEntity | null
}

export type ChannelDeletionMutation<T> = {
  state: AgentStoreState
  result: T
  audits: TaskMutationAuditEntity[]
}

export type AgentPlatformStateStore = {
  getState: () => Promise<AgentStoreState>
  update: (
    updater: (state: AgentStoreState) => AgentStoreState,
    options?: AgentPersistentWriteOptions
  ) => Promise<AgentStoreState>
  replace: (state: AgentStoreState) => Promise<AgentStoreState>
  // SQLite stores implement this so task definitions and their audit entry commit together.
  transactTaskAutomationMutation?: <T>(input: {
    mutate: (state: AgentStoreState) => TaskAutomationMutation<T>
    rejectedAudit: (state: AgentStoreState, error: unknown) => TaskMutationAuditEntity
  }) => Promise<T>
  recordTaskMutationAudit?: (audit: TaskMutationAuditEntity) => Promise<void>
  transactTaskRunAdmission?: <T>(input: {
    mutate: (state: AgentStoreState) => TaskRunAdmissionMutation<T>
    rejectedAudit: (state: AgentStoreState, error: unknown) => TaskMutationAuditEntity
  }) => Promise<T>
  transactTaskRunLogMutation?: <T>(input: {
    mutate: (state: AgentStoreState) => TaskRunLogMutation<T>
  }) => Promise<T>
  transactChannelDeletionMutation?: <T>(input: {
    channelId: string
    mutate: (state: AgentStoreState) => ChannelDeletionMutation<T>
  }) => Promise<T>
  upsertTaskRunLog?: (log: import('../schemas/taskSchemas').TaskRunLogEntity) => Promise<import('../schemas/taskSchemas').TaskRunLogEntity>
  patchTaskRunLog?: (
    runLogId: string,
    patch: Partial<import('../schemas/taskSchemas').TaskRunLogEntity>
  ) => Promise<import('../schemas/taskSchemas').TaskRunLogEntity | null>
  recordRuntimeTaskRun?: (
    taskId: string,
    input: { startedAt: string; updatedAt: string }
  ) => Promise<import('../schemas/taskSchemas').ScheduledTaskEntity | null>
  pauseTaskForFailureCircuit?: (
    taskId: string,
    updatedAt: string
  ) => Promise<import('../schemas/taskSchemas').ScheduledTaskEntity | null>
}

export type AgentPlatformQueryAdapters = {
  agents?: {
    get: (id: string) => AgentEntity | null
    list: (options?: AgentListOptions) => { agents: AgentEntity[]; total: number }
  }
  workspaces?: {
    list: (options?: { includeSystem?: boolean }) => AgentWorkspaceEntity[]
    getById: (id: string, options?: { includeSystem?: boolean }) => AgentWorkspaceEntity | null
    findByPath: (path: string) => AgentWorkspaceEntity | null
  }
  sessions?: {
    listByCursor: (query?: ListAgentSessionsQuery) => CursorPaginationResponse<Pick<AgentSessionEntity, 'id'>>
    /**
     * 幂等键查询：按「智能体 + 自动会话幂等键」取一条会话。键是 `originRef`（这一次运行）而不是
     * `description`——后者可改、且内置会话按语言各存一份。**缺了它就只能全量读**，
     * 所以 SQLite 仓储实现它，组合根整份传进来。
     */
    findByAutomationRef?: (agentId: string, originRef: string) => AgentSessionEntity | null
  }
  messages?: {
    listByCursor: (
      sessionId: string,
      query?: AgentSessionMessagesListQuery
    ) => CursorPaginationResponse<Pick<AgentSessionMessageEntity, 'id'>>
  }
  tasks?: {
    list: (
      agentId: string,
      options?: { limit?: number; offset?: number; includeHeartbeat?: boolean }
    ) => { tasks: import('../schemas/taskSchemas').ScheduledTaskEntity[]; total: number }
    listLogs: (
      taskId: string,
      options?: { limit?: number; offset?: number }
    ) => { logs: import('../schemas/taskSchemas').TaskRunLogEntity[]; total: number }
    get?: (taskId: string) => import('../schemas/taskSchemas').ScheduledTaskEntity | null
    listPage?: (query: {
      agentId?: string
      status?: import('../schemas/taskSchemas').ScheduledTaskEntity['status']
      cursor?: string
      limit?: number
    }) => {
      tasks: import('../schemas/taskSchemas').ScheduledTaskEntity[]
      total: number
      nextCursor?: string
    }
    upsertLog?: (log: import('../schemas/taskSchemas').TaskRunLogEntity) => void
  }
  taskDeliveryAttempts?: {
    listByRun: (
      runLogId: string,
      options?: { limit?: number; offset?: number }
    ) => { attempts: import('../schemas/taskSchemas').TaskDeliveryAttemptEntity[]; total: number }
  }
  channelDeliveryAttempts?: {
    listTaskAttempts: (input: { agentId: string; runLogId: string; limit: number; offset: number }) => {
      attempts: Array<{ id: string; channelId: string; status: import('../../../channels/ChannelDeliveryContracts').ChannelDeliveryStatus; errorCode: string | null; createdAt: string; completedAt: string | null }>
      total: number
    }
  }
  channelDeliveryTargets?: {
    hasEnabledTarget: (channelId: string, agentId: string) => boolean
  }
  /**
   * 过程事件账本的读侧（r49 §3.1）：只读、永远带 `sessionId`。
   *
   * 三个读法对应界面三种需要：一段 epoch 的全部事件、折起的一段（seq 区间）、
   * 这个会话有几段 epoch。行形状直接用仓储的 `AgentSessionEventRecord`，不在这边再抄一份。
   */
  sessionEvents?: {
    listByEpoch: (input: {
      sessionId: string
      runtimeEpoch: string
    }) => import('../repositories/agentSessionEvents').AgentSessionEventRecord[]
    listBySeqRange: (input: {
      sessionId: string
      runtimeEpoch: string
      fromSeq: number
      toSeq: number
    }) => import('../repositories/agentSessionEvents').AgentSessionEventRecord[]
    listEpochs: (input: {
      sessionId: string
    }) => import('../repositories/agentSessionEvents').AgentSessionEventEpochSummary[]
    /** 过程记录从什么时候开始（账本版本行的 updated_at）；读不出返回 null。 */
    ledgerSince?: () => string | null
  }
  taskRunLogs?: {
    get: (runLogId: string) => import('../schemas/taskSchemas').TaskRunLogEntity | null
    getOwnerForTask?: (taskId: string) => string | null
  }
  taskMutationAudits?: {
    listByTask: (
      taskId: string,
      options?: { limit?: number; offset?: number }
    ) => { audits: TaskMutationAuditEntity[]; total: number }
    listByAgent: (
      agentId: string,
      options?: { limit?: number; offset?: number }
    ) => { audits: TaskMutationAuditEntity[]; total: number }
  }
  channels?: {
    list: (query?: AgentChannelListQuery) => AgentChannelEntity[]
    findBySessionId: (sessionId: string) => AgentChannelEntity | null
    listByTaskId: (taskId: string) => AgentChannelEntity[]
    listTaskIdsByChannelId: (channelId: string) => string[]
    upsert?: (channel: AgentChannelEntity) => void
    delete?: (channelId: string) => void
    /** @deprecated Task subscription writes are command-service only. */
    replaceSubscriptionsForTask?: (taskId: string, channelIds: readonly string[]) => void
  }
}

export type AgentListOptions = {
  search?: string
  limit?: number
  offset?: number
  sortBy?: 'orderKey' | 'createdAt' | 'updatedAt' | 'name'
  sortOrder?: 'asc' | 'desc'
}

export type AgentEntitySearchItem = {
  type: 'agent'
  id: string
  title: string
  subtitle?: string
  emoji?: string
  updatedAt: string
  target: { agentId: string }
}

export type SessionEntitySearchItem = {
  type: 'session'
  id: string
  title: string
  subtitle?: string
  updatedAt: string
  target: { sessionId: string; agentId: string | null }
}

