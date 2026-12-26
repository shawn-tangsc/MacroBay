/**
 * 殿读口的**形状**（通用层）：列表行、翻页、详情、巡检、token、监看。
 *
 * 从产品读口搬来，只做两类改动：
 *  - `actorKey` 是字符串（谁在册由名册决定，形状不认识具体角色）；
 *  - 详情里原来嵌着的两个产品类型（市场状态详情 / 新闻分析详情）收成一个
 *    `rowDetail: Record<string, unknown>`，并给「没读到」一个显式位 `detailUnavailable`。
 */
import { workLogStatusesOf, type WorkLogEventKind, type WorkLogStatus } from '../contracts/workLog'

/** 一单的 token 用量（用户 2026-12-12）：写侧落 `payload.tokens`。缺项就不给，不补 0。 */
export type WorkLogTokens = Readonly<{
  input?: number
  output?: number
  cached?: number
  calls?: number
}>

/** 兜底监看三态（与平台 `groupTaskMonitorStates` 同一份闭集，用例两边逐条比）。 */
export const workLogMonitorStates = ['active', 'stalled', 'settled'] as const
export type WorkLogMonitorState = (typeof workLogMonitorStates)[number]

export type WorkLogMonitor = Readonly<{
  state: WorkLogMonitorState
  reason: string
  lastProgressAt: string
  lastCheckedAt: string
  lastSpeaker: string
  escalationCount: number
  lastEscalatedAt: string | null
}>

export type WorkLogListItem = Readonly<{
  seq: number
  workKey: string
  revision: number
  actorKey: string
  moduleId: string | null
  eventKind: WorkLogEventKind
  status: ReturnType<typeof workLogStatusesOf>[number]
  titleKey: string
  titleParams: Readonly<Record<string, unknown>>
  occurredAt: string
  recordedAt: string
  /** 正文还在不在：`expired`＝本库能证明被清理；`unknown`＝指针指向别的库，本库证不了。 */
  bodyState: 'ok' | 'expired' | 'unknown'
  detailRef: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
  recordCount?: number
  ruleTrigger?: string
  summary?: string
  tokens?: WorkLogTokens
  deepReviewTransferred?: true
  monitor?: WorkLogMonitor
  /** 读口现算的格子（不进库）：缺输入的行没有这个字段，不把「算不出」当「准时」。 */
  computedFields?: Readonly<Record<string, unknown>>
  /** 产品账给的通用结论（`HallRecordVerdictPort`）；没有就不出现。 */
  statusChip?: import('../contracts/verdict').HallStatusChip
  /** 两源打架（产品账给的通用药丸形状，与 statusChip 同构）；没有就不出现。 */
  statusConflict?: import('../contracts/verdict').HallStatusChip
  /** 卡面结论下方那一整行（产品给键；壳按通用形状解析成 `前缀 · 后缀`）；没有就不出现。 */
  statusLine?: import('../contracts/verdict').HallStatusLine
  /** 交接行：这条工作链交给了谁（库里 handoff_to 列；首页据此画流程边）。 */
  handoffTo?: string
  /** 接手行：从谁手里接下（库里 accepted_from 列；首页据此画流程边）。 */
  acceptedFrom?: string
}>

export type WorkLogPage = Readonly<{
  items: readonly WorkLogListItem[]
  nextAfterSeq: number | null
  nextBeforeSeq: number | null
  oldestSeq: number | null
  hasMore: boolean
  cursorExpired: boolean
  /**
   * `reportableOnly` 列表里被「固定角色不进任务列表」这一条判据隐藏的折叠行数（chief / channel-bot）。
   * 只统计固定角色这一档；无对象/无摘要/skipped/对账等其他隐藏原因不计入。界面用它在
   * 「有记录但被规则隐藏」与「确实没有记录」之间区分，避免空态说假话。
   */
  hiddenFixedRoleCount?: number
  /**
   * 与 `hiddenFixedRoleCount` 同一批被「固定角色不进任务列表」隐藏的折叠行（只算固定角色这一条判据）。
   * 读口把它们单独返回，首页据此把今日用量与交棒连线算全；它们不出现在 `items`，不进任务列表。
   */
  hiddenFixedRoleItems?: readonly WorkLogListItem[]
}>

/** 列表查询参数（平台自己的形状：读口与取页共用，不再反向依赖 store 类型）。 */
export type WorkLogListQueryInput = Readonly<{
  afterSeq?: number | null
  beforeSeq?: number | null
  limit?: number
  actorKeys?: readonly string[]
  eventKinds?: readonly WorkLogEventKind[]
  reportableOnly?: boolean
  homeSentinels?: boolean
  includeUnproductive?: boolean
}>

export type WorkLogDetail = Readonly<{
  workKey: string
  items: readonly WorkLogListItem[]
  /** 整条链的正文状态：本库能证明被清理＝`expired`；指向别的库＝`unknown`，**不许返回空**。 */
  bodyState: 'ok' | 'expired' | 'unknown'
  reasonCode?: 'body-retention-elapsed' | 'body-in-other-store'
  bodyRetentionDays?: number
  /** 解读正文（跨库读回来的那一段）。读不到就不给字段，不画空白冒充「读到了」。 */
  body?: Readonly<{ text: string }>
  /** 分析正文与触发来源。读不到整个字段不出现。 */
  analysisBody?: Readonly<{ paragraphs: readonly string[]; dataGaps?: readonly string[]; triggerReason?: string }>
  /**
   * 行级补充（原市场状态详情 / 新闻分析详情）：由详情投影端口给，通用层不认识里面的字段。
   */
  rowDetail?: Readonly<Record<string, unknown>>
  /**
   * 详情没读到（端口注册了但抛错）。与「没有详情」是两件事：
   * 有它时界面说「没读到」，没有它又没有 `rowDetail` 才是「确实没有」。
   */
  detailUnavailable?: true
  /** 这条链最新一行的通用结论/冲突（与列表同一口径；来自 `HallRecordVerdictPort`）。 */
  statusChip?: import('../contracts/verdict').HallStatusChip
  statusConflict?: import('../contracts/verdict').HallStatusChip
  statusLine?: import('../contracts/verdict').HallStatusLine
}>

export type WorkLogCompletenessMiss = 'object' | 'summary' | 'evidence'

export type WorkLogCompletenessActor = Readonly<{
  actorKey: string
  total: number
  incomplete: number
  missing: Readonly<Record<WorkLogCompletenessMiss, number>>
  samples: readonly string[]
}>

export type WorkLogCompletenessReport = Readonly<{
  cutoff: string
  historical: number
  byActor: readonly WorkLogCompletenessActor[]
}>

/** 状态词：一行读出来是旧状态还是统一生命周期，都属于这个联合。 */
export type WorkLogRowStatus = WorkLogStatus
