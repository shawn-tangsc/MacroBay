/**
 * 午马（持仓 + 复盘）的状态与原因码闭集（技术设计 §4.1）。
 *
 * 只有数据与类型：读侧、文案键与测试都从这里取，不在别处另写一套自由文本。
 * 原因码不上屏：界面按码查两语句子（两语键集相等）。
 */

export const CONNECTION_STATUS_VALUES = [
  'not-configured', 'disabled', 'testing', 'ready', 'failed'
] as const
export type ConnectionStatus = (typeof CONNECTION_STATUS_VALUES)[number]

export const CONNECTION_FAILURE_CODES = [
  'invalid-credentials', 'permission-insufficient', 'ip-not-allowlisted',
  'network-error', 'exchange-unavailable', 'rate-limited', 'unknown'
] as const
export type ConnectionFailureCode = (typeof CONNECTION_FAILURE_CODES)[number]

export const PERMISSION_ITEM_STATUS_VALUES = [
  'available', 'missing-permission', 'check-failed', 'unchecked'
] as const
export type PermissionItemStatus = (typeof PERMISSION_ITEM_STATUS_VALUES)[number]

export const SYNC_STATUS_VALUES = [
  'disabled', 'idle', 'syncing', 'healthy', 'degraded', 'blocked'
] as const
export type SyncStatus = (typeof SYNC_STATUS_VALUES)[number]

export const STREAM_STATUS_VALUES = [
  'disabled', 'connecting', 'live', 'reconnecting', 'blocked'
] as const
export type StreamStatus = (typeof STREAM_STATUS_VALUES)[number]

/** 四种数据可取性互不冒充，也都不写成 0。 */
export const AVAILABILITY_VALUES = [
  'available', 'missing', 'unavailable', 'not-applicable'
] as const
export type Availability = (typeof AVAILABILITY_VALUES)[number]

/** 空持仓是数据为空，不是一种可用性状态。 */
export const PORTFOLIO_AVAILABILITY_VALUES = [
  'never-synced', 'syncing', 'fresh', 'stale', 'partial', 'unavailable'
] as const
export type PortfolioAvailability = (typeof PORTFOLIO_AVAILABILITY_VALUES)[number]

export const TOTAL_AVAILABILITY_VALUES = ['complete', 'partial', 'unavailable'] as const
export type TotalAvailability = (typeof TOTAL_AVAILABILITY_VALUES)[number]

export const TRADE_STATUS_VALUES = ['open', 'closed', 'needs-review'] as const
export type TradeStatus = (typeof TRADE_STATUS_VALUES)[number]

export const RECONSTRUCTION_STATUS_VALUES = ['ok', 'needs-review'] as const
export type ReconstructionStatus = (typeof RECONSTRUCTION_STATUS_VALUES)[number]

export const RELIABILITY_VALUES = [
  'confirmed', 'estimated', 'incomplete', 'needs-review'
] as const
export type Reliability = (typeof RELIABILITY_VALUES)[number]

export const INCOME_ASSIGNMENT_STATUS_VALUES = ['assigned', 'unassigned'] as const
export type IncomeAssignmentStatus = (typeof INCOME_ASSIGNMENT_STATUS_VALUES)[number]

export const REVIEW_STATUS_VALUES = ['running', 'succeeded', 'failed'] as const
export type ReviewStatus = (typeof REVIEW_STATUS_VALUES)[number]

export const REVIEW_FRESHNESS_VALUES = ['current', 'stale'] as const
export type ReviewFreshness = (typeof REVIEW_FRESHNESS_VALUES)[number]

export const REVIEW_COMPLETENESS_VALUES = ['complete', 'partial', 'unknown'] as const
export type ReviewCompleteness = (typeof REVIEW_COMPLETENESS_VALUES)[number]

export const REVIEW_STATE_VALUES = [
  'concluded', 'partial', 'needs-review', 'unavailable'
] as const
export type ReviewState = (typeof REVIEW_STATE_VALUES)[number]

export const REVIEW_FAILURE_CODES = ['model-failed', 'shape-invalid', 'cancelled'] as const
export type ReviewFailureCode = (typeof REVIEW_FAILURE_CODES)[number]

export const EXCHANGE_LIST_CATEGORY_VALUES = ['implemented', 'pending'] as const
export type ExchangeListCategory = (typeof EXCHANGE_LIST_CATEGORY_VALUES)[number]

/** 同步策略三档（全局默认 + 单连接覆盖）；有效策略由唯一解析函数给出。 */
export const SYNC_POLICY_VALUES = ['manual', 'balanced', 'realtime'] as const
export type SyncPolicy = (typeof SYNC_POLICY_VALUES)[number]

/** 快照/读数的新鲜度三态（复盘记录 `freshness` 与新鲜度计算共用）。 */
export const FRESHNESS_VALUES = ['fresh', 'stale', 'unknown'] as const
export type Freshness = (typeof FRESHNESS_VALUES)[number]

/**
 * 原因码闭集（技术设计 §4.1 / §3.2 / §4.4 与午马设计稿 §2.2 点名的码）。
 * 实施时一次定齐；两语文案键集必须与它相等。
 */
export const REASON_CODES = [
  // 连接 / 同步 / 数据可取性
  'no-connection',
  'not-enabled',
  'invalid-credentials',
  'permission-insufficient',
  'ip-not-allowlisted',
  'not-yet-synced',
  'sync-in-progress',
  'stale-snapshot',
  'partial-accounts',
  'stream-disconnected',
  'rate-limited',
  'network-error',
  'exchange-unavailable',
  // 连接命令 / 交易所目录
  'exchange-not-implemented',
  'connection-limit-reached',
  'secret-vault-unavailable',
  'write-permission-detected',
  // 交易重建 / 收入归因 / 数据缺口
  'history-window-truncated',
  'instrument-metadata-unavailable',
  'unsupported-income-type',
  'unsupported-market',
  'unsupported-symbol',
  'invalid-request',
  'no-matching-trade',
  'multiple-candidates',
  'no-open-lifecycle',
  'multiple-candidate-trades',
  'no-reducing-execution-match',
  'multiple-reducing-event-matches',
  'realized-pnl-divergence',
  'missing-execution',
  'unassigned-income',
  'missing-field',
  'source-unreadable',
  'unpriced-asset',
  'wallet-unavailable',
  'mixed-settlement-unit',
  // 复盘
  'review-input-changed',
  'review-freshness',
  'model-failed',
  'unknown'
] as const
export type ReasonCode = (typeof REASON_CODES)[number]
