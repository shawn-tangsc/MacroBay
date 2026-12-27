/**
 * 框架无关能力门面：生帖（生成、改版、投递与收口）入口。
 *
 * 产品与壳只从这里取能力；今天内部全部委托当前提供方（`frameworks/dsh`）。
 * 只做转发，不新增能力、不改行为。
 */
export type {
  PostGenerationProgress,
  PostGenerationRequest,
  PostGenerationRunner,
  PostgenFlow,
  PostGenerationSeedCandidate,
  PostGenerationGateConclusion,
  PostGenerationHotTopicSnapshot,
  PostLookup,
  PostLookupEntry,
  PostRecordView,
  PostRevisionTarget,
  PostReviseRunner,
  RevisionChannelContext,
  RevisionDraftView
} from '../frameworks/dsh/dshPostGenerationRunner'
export {
  postGenerationProgressOf,
  postGenerationRunner,
  getPostLookup,
  forgetPostLookupForTest,
  postRecordOf,
  postRevisionDraftOf,
  postRevisionTargetOf,
  postReviseRunnerOf,
  recordPostRevisionChannel,
  recordPostRevisionDelivery,
  setPostGenerationProgressReader,
  setPostGenerationRunner,
  setPostLookup,
  setPostRecordReader,
  setPostRevisionChannelRecorder,
  setPostRevisionChannelSender,
  setPostRevisionDeliveryRecorder,
  setPostRevisionDraftReader,
  setPostRevisionTargetReader,
  setPostReviseRunner,
  sendRevisionToChannel
} from '../frameworks/dsh/dshPostGenerationRunner'

export type {
  ExistingFinishState,
  FallbackFinishPort,
  FallbackFinishRequest,
  FallbackFinishResult,
  ReportedFinish,
  ReportedFinishStatus
} from '../frameworks/dsh/dshPostGenerationFinishReports'
export {
  fallbackFinishOf,
  finishStateOf,
  forgetReportedFinishesForTest,
  reportGroupTaskFinished,
  reportedFinishOf,
  setFallbackFinishPort,
  setFinishStateProbe
} from '../frameworks/dsh/dshPostGenerationFinishReports'

export type { FreshnessVerdict } from '../frameworks/dsh/postFreshness'
export { FRESH_HOURS_POLICY_OR_EARNINGS, eventTimeOf, freshnessOf, isPolicyOrEarnings } from '../frameworks/dsh/postFreshness'
export { resetPostDispatchDedupeForTest } from '../frameworks/dsh/dshPostDispatchDedupe'
export type {
  PostCandidateDirectStart,
  PostCandidateDirectStartResult
} from '../frameworks/dsh/registerDshIpc'
export { setPostCandidateDirectStart } from '../frameworks/dsh/registerDshIpc'
export type {
  PostCandidatePoolDelete,
  PostCandidatePoolDeleteCode,
  PostCandidatePoolDeleteResult
} from '../frameworks/dsh/registerDshIpc'
export { POST_CANDIDATE_POOL_DELETE_CODES, setPostCandidatePoolDelete } from '../frameworks/dsh/registerDshIpc'
export type {
  PostCandidatePickCode,
  PostCandidatePickInput,
  PostCandidatePickRequest,
  PostCandidatePickResult
} from '../frameworks/dsh/postCandidatePickPort'
export { currentPostCandidatePickRequest, setPostCandidatePickRequest } from '../frameworks/dsh/postCandidatePickPort'
export { readDshSessionPendingToolCalls } from '../frameworks/dsh/dshRunUsage'
export { readDshRoomMemberSessions } from '../frameworks/dsh/dshPostgenRoomMembers'
export type { DshRoomMemberSession } from '../frameworks/dsh/dshPostgenRoomMembers'
