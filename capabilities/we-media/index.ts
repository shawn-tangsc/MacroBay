/**
 * we-media（新闻编辑部 · 巳蛇）能力包的公开入口。
 *
 * 迁包进行中（W1）：先搬「契约与形状」——发帖页、生成流水线、帖子库回写、详情抽屉共用的类型与解析。
 * 运行时入口只导出主进程可用的符号；**不许静态导出 `.tsx`/CSS**（渲染层走 `./ui`）。
 */
export * from './contracts/publishBoard'
export { postGenerationResultCopy } from './i18n/postGenerationNotificationCopy'
export * from './contracts/postGenerationItems'
export * from './contracts/postGenerationPost'
export * from './contracts/postGenerationDeliveryFields'
export * from './contracts/postGenerationBrief'
export { parseCardItems } from './contracts/postCardTraces'
export {
  cardTracesOf,
  parseCardTraces,
  EMPTY_CARD_TRACES,
  type CardArgument,
  type CardEmotion,
  type CardTraces
} from './contracts/cardTraces'
export {
  concludedStatusOf,
  accountConflictOf,
  hasPostOf,
  latestWorkLogItemOf,
  postConclusionOf,
  runConclusionOf,
  type PostConclusion,
  type RunConclusion
} from './contracts/postRunOutcome'
export type { PostRunSource } from './contracts/postRunSource'
export type { PostBoardReadPort } from './contracts/postBoardPort'
export {
  createPostRunSourceReader,
  currentPostRunSourceReader,
  setPostRunSourceReader,
  type PostRunSourceReader
} from './contracts/postRunSourceReader'

// ── 生成流水线（W2）──────────────────────────────────────────────────────────
export * from './workflow/postGenerationFailure'
export * from './workflow/postGenerationGroupPost'
export * from './workflow/postGenerationMaterial'
export * from './workflow/postGenerationPostOf'
export * from './workflow/postGenerationReview'
export * from './workflow/postGenerationRevise'
export * from './workflow/postGenerationStepMarkers'
export {
  prepOfText,
  prepOfCardAndOutline,
  stepNamedOf,
  RECEIPT_NAMES,
  receiptItemsOf,
  receiptSnapshotOfStep,
  LEGACY_PLAN_STYLE_FORM,
  planFormOf,
  type ReceiptName,
  type ReceiptSnapshot
} from './workflow/postGenerationTraceFields'
export * from './workflow/postGenerationDeadline'
export * from './workflow/postWorkflowTimeouts'
export * from './workflow/postGenerationRecordWrite'
export * from './workflow/postGenerationRevisionWake'
export type {
  PostWorkLogAppendPort,
  PostWorkLogStorePort
} from './contracts/workLogPort'

// ── 生成流水线（W2b）────────────────────────────────────────────────────────
export * from './workflow/postGenerationNaming'
export {
  channelPlainTextOf,
  plainPhoneText,
  postGenerationBodyOf,
  postGenerationNotificationOf,
  postGenerationNotificationOfPost,
  postGenerationNotificationOfRevision,
  postGenerationSenderHeadOf,
  postGenerationTitleOf,
  type PostNotificationDraft
} from './workflow/postGenerationNotifier'
export * from './workflow/postGenerationJudgement'
export * from './workflow/postGenerationStaleGate'
export * from './workflow/postGenerationRestartSweep'
export * from './workflow/postGenerationFallbackFinish'
export { registerPostAgentDirectory, postAgentInfoOf, postAgentIdByTitle, type PostAgentInfo } from './agents/agentDirectory'
export { POST_WRITER_ID_BY_STYLE, SNAKE_ACTOR_KEY, type PostWriterStyle } from './agents/writerStyles'
export {
  registerPostNewsReadPort,
  currentPostNewsReadPort,
  type PostNewsReadPort,
  type PostNewsMaterialView
} from './contracts/newsPort'
export { postWorkLogActorOf } from './contracts/actorDeclaration'
export { snakeActorDeclaration } from './contracts/workLogActorDeclaration'

// ── 生成流水线（W2b-2）──────────────────────────────────────────────────────
export * from './workflow/postGenerationGoal'
export * from './workflow/postGenerationRunFields'
export * from './workflow/postGenerationDelivery'
export * from './workflow/postGenerationPublishAtFinish'
export * from './workflow/postGenerationReadyPort'
export * from './contracts/postSend'
export * from './groups/postGroupDissolve'
export * from './workflow/postGenerationFinish'
export * from './workflow/postGenerationAfterRun'
export * from './workflow/postGenerationWorkflow'
export * from './workflow/postgenFlow'
export * from './workflow/postGenerationThreeStep'
export * from './workflow/postGenerationTrial'

// ── 落库与回写（W3）────────────────────────────────────────────────────────
export * from './records/postPublishWriteBack'
export * from './records/staleWorkSweep'
export * from './entry/registerPostRecordReader'
export * from './entry/submitDeliveryPorts'
export * from './entry/registerPostCapabilityWiring'
export * from './entry/wirePostAskBotWorkflow'
export * from './entry/configureWeMediaRuntime'

// ── 素材与命名（W4）────────────────────────────────────────────────────────
export * from './sources/publishKickoffMaterial'
export { registerPostKickoffCopy, currentPostKickoffCopy, type PostKickoffCopy } from './contracts/copyPort'

// ── 建包声明（W7，纯数据）────────────────────────────────────────────────
export { weMediaCapabilityManifest } from './capability.manifest'
export type { WeMediaAgentDeclaration, WeMediaCapabilityManifest, WeMediaEntrypoint, WeMediaSurface } from './capability.manifest'

export { weMediaDeputyRoles, weMediaLeadRole, weMediaRoleRows, type WeMediaRoleRow } from './agents/roles'

export * from './records/askBotWorkLogSink'

// ── B1 余项（2026-12-20 从产品 askbot / store / ipc 迁入）─────────────────────
export * from './groups/publishGroupRequest'
export * from './store/publishBoardMigrations'
export * from './store/publishBoardOpenedPost'
export * from './store/publishBoardStore'
export { createPublishBoardStoreIfAvailable, wirePostBoard } from './entry/wirePostBoard'
export { wirePostRevise } from './entry/wirePostRevise'
export { wirePostGenerationStack } from './entry/wirePostGenerationStack'
export { createPostRunSourceIpcHandler, registerPostRunSourceIpc } from './ipc/postRunSourceIpc'
export * from './contracts/postRunSourceIpcMethods'
export { createPostBoardListIpcHandler, registerPostBoardListIpc } from './ipc/postBoardIpc'
export * from './contracts/postBoardList'
export * from './contracts/postBoardListIpcMethods'
export {
  createPostBoardListReader,
  currentPostBoardListReader,
  setPostBoardListReader,
  type PostBoardListReader
} from './contracts/postBoardListReader'
export { createCandidateBoardIpcHandler, createCandidateDetailIpcHandler, registerCandidateIpc } from './ipc/candidateIpc'
export * from './contracts/candidate'
export * from './contracts/candidateValidityPolicy'
export * from './contracts/candidateIpcMethods'
export {
  createCandidateReader,
  currentCandidateReader,
  setCandidateReader,
  type CandidateReader
} from './contracts/candidateReader'
export * from './contracts/candidateWrite'
export * from './store/candidateValidityCleanup'
export * from './notifications/candidateHighScoreNotice'
export {
  createCandidateToolPort,
  currentCandidateToolPort,
  setCandidateToolPort,
  type CandidateToolPort
} from './candidates/candidateToolPorts'
export {
  handleDecidePostCandidate,
  handleGetPostCandidate,
  handleReadPostCandidate,
  handleRetryPostCandidate,
  handleSubmitPostCandidate
} from './candidates/toolHandlers'
export {
  submitInternalCandidate,
  type InternalCandidateWriteInput,
  type InternalCandidateWriteResult
} from './candidates/internalCandidateWrite'
export {
  createCalendarInternalCandidateWriter,
  type CalendarInternalCandidateWriter,
  type CalendarInternalCandidateWriterInput,
  type CalendarInternalCandidateWriterResult,
  type CalendarInternalCandidateRole
} from './candidates/calendarInternalCandidateWriter'
export {
  WE_MEDIA_NOTIFICATION_EVENT_IDS,
  WE_MEDIA_PRODUCT_ID
} from './contracts/weMediaIdentity'

// ── 殿行结论端口（B2b-2a，2026-12-21 从产品 agent-hall 迁入）─────────────────
export { createHallRecordVerdictPort, hallVerdictOf, HALL_VERDICT_WORK_KEY_PREFIX, type HallVerdictLatestItem, type HallVerdictSources } from './hall/verdict'
