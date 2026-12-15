/**
 * 兜底监看（用户 2026-12-14）：把「这一单到底停没停」收成**一个纯函数**。
 *
 * 为什么是一个函数而不是各算各的：今天 15:41 那单，群里每几分钟就有人说话，
 * 按「最后一条消息」算，它永远不会「停」；可记录 49 分钟没动过。反过来，
 * 有人在写长稿时，按「没有新消息」算，又会把正在干活的单判死。
 * 所以把 record / messages / speaking / now 一次全喂进来，出一张唯一的结论。
 *
 * 三条口径（都不做内容判断）：
 * 1. **终态优先**：记录已有 succeeded / refused / failed → settled，群里还在说话也不算没做完；
 * 2. **进展只认结构与时刻**：新 revision、带交付标记的真消息、有新内容长度的真消息；
 *    复读式短句（「收到」「好的」）与状态行（kind 有值）都不算；
 * 3. **不判「在等谁」**：平台不知道下一个该谁动，只判「多久没动静」与「有没有人在写」。
 */
import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'

/** 三态（用户 2026-12-14）：「等下一步」平台判不出来，旧取值已删。 */
export const groupTaskMonitorStates = ['active', 'stalled', 'settled'] as const
export type GroupTaskMonitorState = (typeof groupTaskMonitorStates)[number]

/** 「有新内容」的下限：低于它只当复读式回应（如「收到」「好的」），不是推进。 */
export const GROUP_TASK_SUBSTANTIVE_CHARS = 40
/** 同一单两次升级之间的最小间隔（用户 2026-12-14：不许无限刷）。 */
export const GROUP_TASK_ESCALATION_INTERVAL_MS = 5 * 60_000
/**
 * 同一单最多升级几次：**不再封顶**（用户 2026-12-14：「看门狗是能一直推进下去的」）。
 * 保留常量供别处引用；默认不设上限，靠时间窗去重防刷屏。
 */
export const GROUP_TASK_MAX_ESCALATIONS = Number.POSITIVE_INFINITY

export type GroupTaskRecordStatus = 'running' | 'succeeded' | 'refused' | 'failed'

/** 群里一条真消息（状态行不进这里：`statusRows` 只计数）。 */
export type GroupTaskMonitorMessage = Readonly<{
  at: string
  speaker: string
  /** 正文长度（只比长度，不看写的是什么）。 */
  textLength: number
  /** 是否带交付标记（如「【正文】」）；有就一定是推进。 */
  deliveryMarked: boolean
}>

/** 一次判定的全部输入：调用方把所有信号一次给全，函数自己综合。 */
export type GroupTaskMonitorSignal = Readonly<{
  record: Readonly<{ status: GroupTaskRecordStatus; latestRevisionAt: string }>
  messages: readonly GroupTaskMonitorMessage[]
  /** 宿主状态行（paused/missed/done 等）条数：只用来解释「为什么这里不算新消息」。 */
  statusRows: number
  /** 宿主 `room-progress` 的 speaking：谁正在写。 */
  speaking: readonly string[]
  now: number
  stallMs: number
}>

export type GroupTaskMonitorJudgement = Readonly<{
  state: GroupTaskMonitorState
  /** 人话一句：按哪几条判的（事实，不带平台判断）。 */
  reason: string
  /** 最后一次真进展的时刻（ISO）：新 revision 或「有新内容」的真消息。 */
  lastProgressAt: string
}>

const minutesOf = (ms: number): number => Math.max(1, Math.round(ms / 60_000))

const laterOf = (a: string, b: string): string => {
  const at = Date.parse(a)
  const bt = Date.parse(b)
  if (Number.isNaN(at)) return Number.isNaN(bt) ? a : b
  if (Number.isNaN(bt)) return a
  return at >= bt ? a : b
}

/** 真消息算不算「还在推进」：带交付标记，或正文够长（只比结构与长度，不读内容）。 */
export function messageCountsAsProgress(message: GroupTaskMonitorMessage): boolean {
  /**
   * 只有**带交付标记**的话才算进展（用户 2026-12-15：「缺项/没交卡不算进展、不刷新 lastProgressAt」）。
   *
   * 为什么不再按「正文够长」算：群里聊得多的单（长句来回解释）以前会把 `lastProgressAt`
   * 一路刷新成 active，于是 `stalled` 永远不成立、job 永远不升级——「没交卡」的单就这么挂着。
   * 交付标记是结构，聊天长度不是：解释再长也不等于有人交了东西。
   */
  return message.deliveryMarked
}

/**
 * 唯一判定（纯函数：同一份输入永远同一个结论，不读全局、不看时钟以外的外部状态）。
 */
export function judgeGroupTaskMonitor(input: GroupTaskMonitorSignal): GroupTaskMonitorJudgement {
  const { now, stallMs } = input
  const latestRevisionAt = input.record.latestRevisionAt
  const substantive = input.messages.filter(messageCountsAsProgress)
  const progressAt = substantive.reduce((latest, message) => laterOf(latest, message.at), latestRevisionAt)
  // ① 终态优先：有终态就是已结算，不再扫、不再升级。
  if (input.record.status !== 'running') {
    return Object.freeze({ state: 'settled', reason: '已结算：记录已有终态，不再升级', lastProgressAt: progressAt })
  }
  // ② 有人在写：长稿写到一半不算停（但也不刷新「最后进展时刻」）。
  const speaking = input.speaking.map((name) => name.trim()).filter((name) => name !== '')
  if (speaking.length > 0) {
    return Object.freeze({ state: 'active', reason: `有人在写：${speaking.join('、')}`, lastProgressAt: progressAt })
  }
  // ③ 阈值内有过真进展：新版本或「有新内容」的真消息都算。
  const sinceProgress = now - Date.parse(progressAt)
  if (!Number.isNaN(sinceProgress) && sinceProgress < stallMs) {
    const who = substantive.at(-1)
    return Object.freeze({
      state: 'active',
      reason: who === undefined ? '记录刚有新版本' : `最近有新内容：${who.speaker}`,
      lastProgressAt: progressAt
    })
  }
  // ④ 都不成立 → 停住了：reason 写清三条事实（多久没新版本、最后一条真消息是谁·多久前、没人在写）。
  const sinceRevision = now - Date.parse(latestRevisionAt)
  const lastReal = input.messages.at(-1)
  const revisionPart = Number.isNaN(sinceRevision)
    ? '没有可用的记录版本时刻'
    : `${String(minutesOf(sinceRevision))} 分钟没有新版本`
  const messagePart = lastReal === undefined
    ? '群里还没有真消息'
    : `最后一条真消息是 ${lastReal.speaker}（${String(minutesOf(now - Date.parse(lastReal.at)))} 分钟前）`
  const statusPart = input.statusRows === 0 ? '' : `，另有 ${String(input.statusRows)} 条状态行不算消息`
  return Object.freeze({
    state: 'stalled',
    reason: `${revisionPart}，${messagePart}，没人在写${statusPart}`,
    lastProgressAt: progressAt
  })
}

/** 落库形状：`payload.monitor`（与业务 payload 并列，不混进业务字段）。 */
export type GroupTaskMonitor = Readonly<{
  state: GroupTaskMonitorState
  reason: string
  lastProgressAt: string
  lastCheckedAt: string
  lastSpeaker: string
  escalationCount: number
  lastEscalatedAt: string | null
  /**
   * 上一次升级**没发出去**的原因（2026-12-14 真机）：失败不算升级、计数不加，
   * 但要把宿主原话留住，下一轮重试时能查；发成功就清空。
   */
  lastEscalationError?: string | null
}>

/**
 * 把判定结果接成要落库的监看块：升级计数沿用上一版；
 * 一旦离开 stalled（回 active 或已结算）就清零——下一轮重新计（用户 2026-12-14）。
 */
export function monitorBlockOf(input: Readonly<{
  judgement: GroupTaskMonitorJudgement
  previous?: GroupTaskMonitor
  now: number
  lastSpeaker: string
}>): GroupTaskMonitor {
  const previous = input.previous
  const leftStalled = previous !== undefined && previous.state === 'stalled' && input.judgement.state !== 'stalled'
  return Object.freeze({
    state: input.judgement.state,
    reason: input.judgement.reason,
    lastProgressAt: input.judgement.lastProgressAt,
    lastCheckedAt: new Date(input.now).toISOString(),
    lastSpeaker: input.lastSpeaker,
    escalationCount: leftStalled ? 0 : previous?.escalationCount ?? 0,
    lastEscalatedAt: leftStalled ? null : previous?.lastEscalatedAt ?? null,
    lastEscalationError: leftStalled ? null : previous?.lastEscalationError ?? null
  })
}

export type GroupTaskEscalationDecision = Readonly<{
  escalate: boolean
  reason: 'escalate' | 'settled' | 'window' | 'cap'
}>

/**
 * 该不该升级（进群唤醒主理人）：只在 stalled 且过了间隔、没到上限时才升。
 * 去重靠 `lastEscalatedAt` 与 `escalationCount`（落库，重开后不会重复催，也不会忘）。
 */
export function escalationDecisionOf(input: Readonly<{
  judgement: GroupTaskMonitorJudgement
  escalationCount: number
  lastEscalatedAt: string | null
  now: number
  minIntervalMs?: number
  maxEscalations?: number
}>): GroupTaskEscalationDecision {
  if (input.judgement.state === 'settled') return Object.freeze({ escalate: false, reason: 'settled' })
  if (input.judgement.state !== 'stalled') return Object.freeze({ escalate: false, reason: 'window' })
  const maxEscalations = input.maxEscalations ?? GROUP_TASK_MAX_ESCALATIONS
  if (input.escalationCount >= maxEscalations) return Object.freeze({ escalate: false, reason: 'cap' })
  if (input.lastEscalatedAt !== null) {
    const since = input.now - Date.parse(input.lastEscalatedAt)
    const minInterval = input.minIntervalMs ?? GROUP_TASK_ESCALATION_INTERVAL_MS
    if (!Number.isNaN(since) && since < minInterval) return Object.freeze({ escalate: false, reason: 'window' })
  }
  return Object.freeze({ escalate: true, reason: 'escalate' })
}

/**
 * 升级句（用户 2026-12-14）：**只带事实**——最近一句是谁、多久前、群名。
 * 不许写「在等 X」「第 N 棒」「该你了」「没交 X」：平台不知道下一个该谁动，也不猜。
 */
export function escalationMessageOf(input: Readonly<{
  roomName: string
  lastSpeaker: string
  minutes: number
}>): string {
  const minutes = String(Math.max(1, Math.round(input.minutes)))
  const who = input.lastSpeaker.trim() === '' ? '还没人说过话' : `最近一句是 ${input.lastSpeaker} 说的`
  return [
    `@${CHIEF_NAME} 这一单 ${minutes} 分钟没有新进展或者新版本：${who}，群名「${input.roomName}」。`,
    '你看一下上下文，该催就催、该催谁就催谁；已经结单就按结单收口。'
  ].join('\n')
}
