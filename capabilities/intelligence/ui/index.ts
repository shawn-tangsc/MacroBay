/**
 * intelligence 能力（申猴 · 情报黑市）的渲染层入口：只转出渲染层要用的纯符号与类型，
 * 从叶子模块直接取，不经过运行时入口 `index.ts`（那条传递图带 node 存储）。
 */
export { NEWS_SENTIMENT_WINDOWS, NEWS_SENTIMENT_WINDOW_MS } from '../schema/newsSentiment'
export type {
  NewsSentimentQuery,
  NewsSentimentSettings,
  NewsSentimentSettingsView,
  NewsSentimentWindow
} from '../schema/newsSentiment'
export { usableTranslatedTitle } from '../news-sentiment/newsTitleLanguage'
export type { NewsSentimentPatrolView } from '../news-sentiment/newsSentimentPatrolView'
export { newsArrivalTemplates } from '../contracts/newsArrivalSentences'
export {
  newsSentimentStorageReasonOfMessage,
  type NewsSentimentStorageReason
} from '../contracts/newsSentimentStorage'
export { SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS } from '../square-hot-topics/squareHotTopicsPatrol'
export type { NewsSentimentFilters } from './news-sentiment/types'
export {
  NEWS_INTERPRETATION_POLL_MS,
  NEWS_INTERPRETATION_WAIT_MS,
  NEWS_SENTIMENT_BACKOFF_REASON_CODE,
  NEWS_SENTIMENT_VISIBLE_STEP,
  NewsSentimentCard,
  NewsSentimentDrawer,
  NewsSentimentFeature,
  NewsSentimentUiProvider,
  createIconTextResolver,
  hasIconText,
  newsSentimentAutoAnalysisSentence,
  useNewsSentiment,
  useNewsSentimentUi
} from './news-sentiment'
export type { NewsSentimentTextResolver, NewsSentimentUiRuntime } from './news-sentiment'
export type {
  NewsInterpretationCopy,
  NewsInterpretationCopyEntry,
  NewsInterpretationCopyInput,
  NewsInterpretationEvidenceScope,
  NewsInterpretationLastRun,
  NewsInterpretationPort,
  NewsInterpretationReadResult,
  NewsInterpretationReadView,
  NewsInterpretationRequestView,
  NewsInterpretationSectionProps,
  NewsSentimentClientPort,
  NewsSentimentItemDetail,
  NewsSentimentItemView,
  NewsSentimentUnavailableView,
  NewsSentimentView
} from '../contracts/newsSentimentUiContracts'
/* 能力设置面（2026-12-19 S2）：真实实现在 `../settings/`，只经这里跨根转出；
 * 生成表 `capabilitySettingsLoaders` 按 `settings[].component` 的文件名取同名导出。 */
export { NewsSourcesSettings } from '../settings/NewsSourcesSettings'
export { ProcessingEntryRow } from '../settings/ProcessingEntryRow'
export { ProcessingSettingsPanel, type ProcessingSection } from '../settings/ProcessingSettingsPanel'
export { newsSentimentSettingsText, resolveNewsSentimentSettingsText } from '../settings/newsSentimentSettingsText'
export {
  NewsAnalysisDetailContent,
  type NewsAnalysisCheck,
  type NewsAnalysisDetailData,
  type NewsAnalysisDetailText,
  type NewsAnalysisMeta,
  type NewsAnalysisQuestion
} from './zodiacHall/newsAnalysisDetail/NewsAnalysisDetailContent'
export { NewsAnalysisScoringBlock } from './zodiacHall/newsAnalysisDetail/NewsAnalysisScoringBlock'
export {
  NewsAnalysisDetailSlot,
  newsAnalysisDetailDataOf,
  newsAnalysisDetailTextOf,
  type NewsAnalysisDetailProjection,
  type NewsAnalysisDetailSlotDetail
} from './zodiacHall/newsAnalysisDetail/NewsAnalysisDetailSlot'
export { registerNewsAnalysisHallDetail } from './zodiacHall/newsAnalysisDetail/registerNewsAnalysisHallDetail'
export { formatTokenCount } from './zodiacHall/tokenCount'
export { NEWS_INTERPRETATION_IPC_METHODS, NEWS_SENTIMENT_IPC_METHODS } from '../contracts/newsIpcMethods'
export {
  newsInterpretationClient,
  readInterpretationSummary,
  requestNewsInterpretation,
  type NewsInterpretationClient,
  type NewsInterpretationRequestClientView,
  type NewsInterpretationRequestViewFitsPort
} from './read/newsInterpretationClient'
export {
  NewsSentimentClientError,
  createNewsSentimentClient,
  newsSentimentClient,
  type NewsSentimentClient
} from './read/newsSentimentClient'
export * from './agentAvatar'

// ── 申猴 · 情报黑市（v2 静态还原；殿头像 surface 入口 = BazaarSurface）──────────
export { BazaarPage, BazaarScreen, type BazaarPageProps, type BazaarScreenProps } from './bazaar/BazaarScreen'
export { BazaarPageEntry } from './bazaar/BazaarPageEntry'
export { BazaarSurface, type BazaarSurfaceProps } from './bazaar/BazaarSurface'
export { bazaarStaticSnapshot } from './bazaar/bazaarStaticData'
export {
  BAZAAR_KEY_BASE,
  bazaarKey,
  type BazaarDeckItem,
  type BazaarHotTopic,
  type BazaarNewsCheck,
  type BazaarNewsItem,
  type BazaarPatrolEntry,
  type BazaarResolveText,
  type BazaarSelection,
  type BazaarStaticMeta,
  type BazaarStaticSnapshot,
  type BazaarWindowId
} from './bazaar/bazaarModel'
