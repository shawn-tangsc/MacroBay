import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type {
  DailyDigestBriefingReadInput,
  DailyDigestBriefingReadResult,
  DailyDigestCounts
} from '../contracts/newsDailyDigest'
import type { NewsInterestProfile } from '../contracts/newsInterestProfile'
import type { MonkeyHandoffRecord } from '../contracts/monkeyHandoff'
import type { WorthyTopicsResult } from '../contracts/postCandidateSource'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { MonkeyLeadJudgment } from '../store/monkeyLeadJudgmentStore'
import type { NewsDailyDigestRecord, NewsDailyDigestStore } from '../store/newsDailyDigestStore'
import type { JudgedNewsMaterialItem, NewsMaterials } from '../store/newsMaterialStore'

export type NewsDailyDigestTrigger = 'scheduled' | 'catch-up'

export type NewsSentimentDigestHead = Pick<
  NewsSentimentRecord,
  'title' | 'titleZh' | 'sourceId' | 'publishedAt' | 'storyKey'
>

export type NewsDailyDigestSources = Readonly<{
  now: () => string
  getTimeZone: () => string
  readJudgedNews: (input: Readonly<{
    since: string
    limit: number
    after?: Readonly<{ judgedAt: string; itemId: string }>
  }>) => readonly JudgedNewsMaterialItem[]
  readMaterials: (itemId: string) => NewsMaterials | undefined
  sentimentOf: (itemId: string) => NewsSentimentDigestHead | undefined
  sourceNameOf?: (sourceId: string) => string | undefined
  readWorthyTopics: (now: string) => WorthyTopicsResult
  listLeadJudgments: (input: Readonly<{ from: string; to: string }>) => readonly MonkeyLeadJudgment[]
  /** 按 `x-post:<statusId>` 取 lead 交接记录（拿 handle / 原帖正文 / 原帖时间）。 */
  handoffLeadOf: (statusId: string) => MonkeyHandoffRecord | undefined
  /** 博主帖信息价值门槛（r55 §十二）：只让 keep（且当前正文与判定一致）的帖入「博主观点」。 */
  isBloggerPostKeep: (statusId: string) => boolean
  readInterestProfile: () => NewsInterestProfile
  readBriefingListedNews: (input: DailyDigestBriefingReadInput) => Promise<DailyDigestBriefingReadResult> | undefined
  store: NewsDailyDigestStore
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
  /** 用例可缩短；缺省取 `newsDailyDigestPolicy.briefingReadTimeoutMs`。 */
  briefingReadTimeoutMs?: number
}>

export type NewsDailyDigestFailedReason =
  | 'invalid-time'
  | 'store-unavailable'
  | 'render-failed'
  | 'submit-unavailable'
  | 'submit-rejected'
  | 'submit-failed'

export type NewsDailyDigestRunResult =
  | Readonly<{ state: 'sent'; localDate: string; timeZone: string; recordId: string; counts: DailyDigestCounts }>
  | Readonly<{ state: 'skipped'; localDate: string; timeZone: string; reasonCode: 'no-content' | 'in-progress' }>
  | Readonly<{ state: 'failed'; localDate?: string; timeZone: string; reasonCode: NewsDailyDigestFailedReason }>
  | Readonly<{ state: 'already-handled'; localDate: string; timeZone: string; record: NewsDailyDigestRecord }>

export type LocalDateTime = Readonly<{ date: string; hour: number; minute: number }>
