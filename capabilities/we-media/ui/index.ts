/**
 * we-media 的**渲染层入口**（设计 §11.4.5：`ui/index.ts`）。
 *
 * 这里除了转出组件，还转出**纯形状与纯函数**（项名表、结论投影、解析器）：这些是详情页要用的，
 * 而 `../index.ts` 会带 `node:sqlite`（判读读口），渲染层静态引它会打不进 bundle。
 * 规则不变：**运行时入口不许导出 `.tsx`/CSS，渲染层入口不许导出 node-only 模块**。
 */
export * from '../contracts/publishBoard'
export * from '../contracts/postGenerationItems'
export * from '../contracts/postGenerationPost'
export * from '../contracts/postGenerationDeliveryFields'
export { parseCardItems } from '../contracts/postCardTraces'
export {
  cardTracesOf,
  parseCardTraces,
  EMPTY_CARD_TRACES,
  type CardArgument,
  type CardEmotion,
  type CardTraces
} from '../contracts/cardTraces'
export {
  accountConflictOf,
  concludedStatusOf,
  hasPostOf,
  latestWorkLogItemOf,
  postConclusionOf,
  runConclusionOf,
  type PostConclusion,
  type RunConclusion
} from '../contracts/postRunOutcome'
export type { PostRunSource } from '../contracts/postRunSource'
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
} from '../workflow/postGenerationTraceFields'
export { POST_STEP_LABELS } from '../workflow/postWorkflowTimeouts'

// ── 殿详情（W5 搬自产品 zodiacHall/postRunDetail|postGenerationDetail）────────
export { PostRunDetailBody, type PostRunBodyProps } from './postRunDetail/PostRunDetailBody'
export { buildPostRunDetail, type PostRunDetail, type PostRunOutcome } from './postRunDetail/postRunDetailModel'
export { POST_RUN_TEXT } from './postRunDetail/postRunDetailText'
export { PostGenerationDetailContent, type PostGenerationPayload } from './postGenerationDetail/PostGenerationDetailContent'
export { registerSnakeHallDetailContent } from './postRunDetail/registerSnakeHallDetail'
export { setPostDetailClient, currentPostDetailClient, type PostDetailClient } from './postDetailClient'
export { registerPostAgentDirectory, postAgentInfoOf, postAgentIdByTitle, isPostAgentName, type PostAgentInfo } from '../agents/agentDirectory'
export { createPostRunSourceClient, type PostRunSourceClient } from './read/postRunSourceClient'
export { createPostBoardListClient, type PostBoardListClient } from './read/postBoardClient'
export type { PostBoardListResult, PostBoardListRow } from '../contracts/postBoardList'
export { createCandidateClient } from './read/candidateClient'
export type {
  CandidateBoardData,
  CandidateBoardInput,
  CandidateBoardResult,
  CandidateDetail,
  CandidateDetailResult
} from '../contracts/candidate'
export * from './agentAvatar'

// ── 巳蛇 · 新闻编辑部（S1 真实数据接入）──────────────────────────────────
export { NewsroomScreen, type NewsroomScreenProps } from './newsroom/NewsroomScreen'
export { NewsroomPageEntry, type NewsroomPageEntryProps } from './newsroom/NewsroomPageEntry'
export { NewsroomSurface, type NewsroomSurfaceProps } from './newsroom/NewsroomSurface'
export { PostDetailPanel, type PostDetailPanelProps } from './newsroom/PostDetailPanel'
export type {
  NewsroomResolveText,
  NewsroomBoardRow,
  NewsroomBoardState,
  NewsroomListState,
  NewsroomPostDetail,
  NewsroomRuntimeView,
  NewsroomSelection,
  PostDetailView
} from './newsroom/newsroomModel'
export { createNewsroomReadClient, NEWSROOM_ACTOR_KEYS, type NewsroomReadClient, type NewsroomReadDeps, type NewsroomHallHost } from './read/newsroomReadClient'
