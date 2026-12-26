/**
 * 通用层殿的唯一公开入口（设计 §9.6.2）：产品与能力只 import 这一个文件。
 *
 * 这里只放**机制**：记录入口（版本/冲突重试/合并/事务/幂等）、声明与端口注册、读口工厂与形状。
 * 具体业务领域词与方法名无关的话，就不该出现在这里。
 *
 * 读口的运行时包装（`readWorkRecords` 这类无参函数）随 2b-2 的装配接上；现在读口以工厂形式导出，
 * 由装配处给定库与名册策略——不在这里猜一个全局数据库。
 */
export {
  appendMergedVersion,
  appendNextVersion,
  configureWorkRecordRuntime,
  hasTerminalRecord,
  hasWorkRecord,
  recordLateWork,
  recordWork,
  withWorkRecordTransaction,
  type WorkRecordInputWithoutMechanics as WorkRecordInput,
  type WorkRecordResult,
  type WorkRecordStorePort
} from './runtime/records'
export { withWorkRecordTransaction as withWorkLogTransaction } from './store/workLogHelpers'
export {
  WORK_LOG_UNKNOWN_ACTOR_KEY,
  WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY,
  workLogActorForAnalysisRun,
  workLogActorForTrigger,
  workLogActorOfRoleKey,
  titleKeyOf,
  type WorkLogAnalysisRunAuthor
} from './contracts/workLogActorResolution'
export {
  currentWorkLogStoreExtension,
  registerWorkLogStoreExtension,
  resetWorkLogStoreExtensionForTests,
  type WorkLogDetailReaders,
  type WorkLogDetailResolvers,
  type WorkLogStoreExtension,
  type WorkLogStorePort
} from './contracts/workLogStoreExtension'
export {
  currentWorkLogWritePointExtension,
  registerWorkLogWritePointExtension,
  resetWorkLogWritePointExtensionForTests,
  type WorkLogBriefingContent,
  type WorkLogBriefingLatest,
  type WorkLogBriefingRecord,
  type WorkLogEventWatchWritePoints,
  type WorkLogWritePointExtension
} from './contracts/workLogWritePointExtension'
export {
  installAgentHallAssembly,
  type AgentHallAssemblyInput,
  type AgentHallDetailProjectionInput
} from './assembly/agentHallAssembly'
export { createWorkLogStore, type WorkLogStore, type WorkLogStoreOptions } from './store/workLogStoreFactory'
export { createWorkLogWritePoints, type WorkLogWritePoints, type RunLogRow } from './store/workLogWritePoints'

export {
  registerActorDeclarations,
  actorDeclarationOf,
  allActorDeclarations,
  renderableDeclarationOf,
  DEFAULT_WORK_LOG_ACTOR_DECLARATION
} from './contracts/actorDeclarations'

export {
  AGENT_HALL_FIXED_ROLES,
  AGENT_HALL_DIAGNOSTICS,
  createWorkLogActorPolicy,
  type AgentRosterPort,
  type RosterAgent,
  type WorkLogActorPolicy
} from './contracts/actorRoster'
export {
  capabilityRegistryAgentRoster,
  rosterAgentsFromCapabilityRegistry,
  type CapabilityRosterEntry
} from './contracts/capabilityRoster'
export {
  currentAgentDirectory,
  registerAgentDirectory,
  resetAgentDirectoryForTests,
  type AgentDirectoryEntry,
  type AgentDirectoryPort
} from './contracts/actorDirectory'

export {
  projectSessionSlotDelayed,
  projectWorkLogDetailSlot,
  registerWorkLogDetailProjection,
  workLogBodyRetentionDays,
  workLogDetailProjection,
  DETAIL_PROJECTION_FAILED_EVENT,
  type WorkLogDetailProjectionPort,
  type WorkLogDetailPointer,
  type WorkLogDetailSlotResult
} from './contracts/detailProjection'

export { createWorkLogReader, type WorkLogReader } from './read/workLogReader'
export {
  handleGetAgentRoster,
  type AgentRosterCatalogEntry,
  type AgentRosterHandlerDeps,
  type AgentRosterRole,
  type RosterAgentEntry,
  type RosterToolEntry
} from './read/agentRosterTool'
export {
  createHallIndex,
  createHallIndexWriter,
  hallIndexPolicy,
  hallIndexWorkIdOf,
  type HallIndex,
  type HallIndexActor,
  type HallIndexEntry,
  type HallIndexKind,
  type HallIndexRow,
  type HallIndexState,
  type HallIndexWriteResult,
  type HallIndexWriter
} from './store/hallIndex'

export {
  currentAgentHallReadPorts,
  registerAgentHallReadPorts,
  type AgentHallReadPorts
} from './contracts/readPorts'
export {
  agentHallActorPolicy,
  currentAgentRoster,
  registerAgentRoster
} from './contracts/rosterRegistry'
export {
  buildAgentHallProjection,
  registerAgentHallDutyPort,
  type AgentHallDeclarationProjection,
  type AgentHallDutyPort,
  type AgentHallDutyProjection,
  type AgentHallProjection,
  type AgentHallRosterEntry
} from './contracts/projection'
export {
  currentHallRecordVerdictPort,
  registerHallRecordVerdictPort,
  type HallRecordVerdict,
  type HallRecordVerdictPort,
  type HallStatusChip,
  type HallStatusChipTone
} from './contracts/verdict'
export {
  HALL_ACTION_STATES,
  currentHallActionProvider,
  registerHallActionProvider,
  type HallActionDescriptor,
  type HallActionItemDescriptor,
  type HallActionProvider,
  type HallActionState
} from './contracts/hallActions'
export {
  HALL_SURFACE_KINDS,
  currentHallSurfacesPort,
  hallSurfaceEntryOf,
  hallSurfacesOf,
  primaryHallSurfaceOf,
  registerHallSurfacesPort,
  type HallSurfaceDeclaration,
  type HallSurfaceEntry,
  type HallSurfaceKind,
  type HallSurfaceTitle,
  type HallSurfacesPort
} from './contracts/surfaces'
export {
  capabilitySurfacesPortFromRegistry,
  registerCapabilitySurfacesPort,
  type CapabilitySurfacesRegistryEntry
} from './contracts/capabilitySurfaces'
export {
  AGENT_HALL_COPY_MAX_REQUESTS,
  currentAgentHallCopyPort,
  parseAgentHallCopyInput,
  registerAgentHallCopyPort,
  resolveAgentHallCopy,
  type AgentHallCopyInput,
  type AgentHallCopyLanguage,
  type AgentHallCopyParams,
  type AgentHallCopyPort,
  type AgentHallCopyRequest
} from './contracts/copy'
export {
  emitAgentHallActivity,
  emitAgentHallAppended,
  emitAgentHallStream,
  parseAgentHallStream,
  registerAgentHallEventSender,
  type AgentHallStreamPayload
} from './runtime/events'
export {
  HALL_LINE_PART_KINDS,
  HALL_STREAM_COALESCE_MS,
  HALL_STREAM_LIMIT,
  HALL_STREAM_LOG_FILE_NAME,
  HALL_STREAM_PAGE_SIZE,
  HALL_STREAM_RETENTION_MS,
  HALL_STREAM_TEXT_LIMIT,
  appendHallLine,
  configureHallStreamLog,
  hallLinePartsWithFailure,
  parseHallStreamQuery,
  readHallLines,
  readHallStreamPage,
  sanitizeHallLineText,
  type HallLine,
  type HallLinePart,
  type HallLinePartKind,
  type HallStreamLog,
  type HallStreamPage,
  type HallStreamQuery
} from './runtime/hallStreamLog'
export { applyHallVerdictsOnDetail, applyHallVerdictsOnPage } from './read/workLogVerdict'
export { parseAgentHallListInput } from './read/workLogListRequest'

export { runAgentTask, type AgentTaskInput, type AgentTaskResult } from './ai/runAgentTask'
export { beginAgentTask, runAgentTaskWithPort, type AgentTaskHandle, type AgentTaskRunInput } from './ai/agentTaskHandle'
export { reconcileOpenAgentTasks, type ReconcileResult } from './ai/reconcileAgentTasks'
export {
  configureAgentTurn,
  agentTurn,
  type AgentTurnPort,
  type AgentTurnRequest,
  type AgentTurnResult,
  type AgentTurnUsage,
  type AgentStep,
  type AgentSubDispatch
} from './ai/agentTurn'
export {
  createAgentTurnPortForRoles,
  registerAgentTurnForRoles,
  type AgentTurnRoleKeyRow
} from './ai/agentTurnRegistration'
export { addAgentTurnUsage, agentTurnUsagePayloadOf, initialAgentTurnUsage } from './ai/agentTurnUsage'

export type {
  WorkLogCompletenessActor,
  WorkLogCompletenessReport,
  WorkLogDetail,
  WorkLogListItem,
  WorkLogListQueryInput,
  WorkLogMonitor,
  WorkLogPage
} from './read/workLogShapes'

export {
  WORK_LOG_UNIFIED_EVENT_KIND,
  unifiedWriteStatusOf,
  LEGACY_WORK_LOG_STATUS_MAP,
  WORK_LOG_ACTION_STATUS,
  workLogActions,
  workLogLifecycleStatuses,
  workLogPolicy,
  type WorkLogAction,
  type WorkLogActorDeclaration,
  type WorkLogRecordInput
} from './contracts/workLog'

export {
  GROUP_TASK_WORK_KEY_PREFIX,
  groupTaskWorkKey,
  isGroupTaskWorkKey,
  groupTaskRowInputOf,
  recordGroupTaskRow,
  type GroupTaskAcceptRow,
  type GroupTaskCloseOutcome,
  type GroupTaskCloseRow,
  type GroupTaskLegRow,
  type GroupTaskRecordRow,
  type GroupTaskStartRow
} from './contracts/groupTaskRecord'

export {
  createGroupTaskMonitorWorkLogPorts,
  type GroupTaskMonitorWorkLog,
  type GroupTaskMonitorWorkLogPorts
} from './integration/groupTaskMonitorWorkLogPorts'
export { wireGroupTaskMonitorJob } from './integration/wireGroupTaskMonitorJob'

export { readRunningChainsBefore, type RunningChainRow } from './store/workLogReconcileRows'
export {
  PURGED_RECONCILED_WORK_LOG_TABLE, purgeMistakenReconciledWorkLogs, reportReconciledWorkLogPurge,
  type ReconciledPurgeReport, type ReconciledPurgeSample
} from './store/workLogReconciledPurge'

export {
  createWorkLogActivity, registerWorkLogActivity, currentWorkLogActivity,
  workLogActivitySteps, workLogActivityActorName,
  type WorkLogActivity, type WorkLogActivityItem, type WorkLogActivityOptions,
  type WorkLogActivitySnapshot, type WorkLogActivityStep, type WorkLogRunState
} from './read/workLogActivity'
export { analysisCallCountOf, runUsageInputsOf, type RunCallUsage } from './read/workLogRunTokens'
export {
  PURGED_COLLECT_WORK_LOG_TABLE, purgeMistakenCollectionWorkLogs,
  type CollectionWorkLogPurgeReport
} from './store/workLogCollectionPurge'

export {
  hallStreamLineTextOf, appendWorkLogStreamLine, hallStreamLineInputOfRuntime,
  configureHallStreamTextResolvers,
  type HallStreamLineInput
} from './runtime/workLogStreamLine'
export { createWorkLogStreamQueue, type WorkLogStreamQueue } from './runtime/workLogStreamQueue'
export {
  currentHallStreamLanguage, setHallStreamLanguage, resetHallStreamLanguageForTests,
  type HallStreamLanguage
} from './runtime/hallStreamLanguage'

export { beginChiefProductWorkLog, type ChiefProductActionKind, type ChiefProductActionLog } from './runtime/chiefActionWorkLog'
export { withWorkLogActivity } from './runtime/workLogActivityWindow'
