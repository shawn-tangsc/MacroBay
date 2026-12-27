/**
 * 写手/评论按需起（§9.36.3 / PRD v59 A114）：起单前只看**已存字段**求值一次。
 *
 * 两件事分开：
 * - `skip`：本来就不该写（未过初评/未入池/过期/已用/在编/不可写/无内容/掉榜等）；
 * - `defer`：缺关键内容，等补齐再起（当前能从已存字段判出的只有热点解读未到）。
 *
 * 判定只读候选状态、可写性、有效期/时效派生、内容有无、来源键与文本段数，不读正文做内容判断。
 * `start` 之后仍走固定 8 棒（§9.47.3），本函数不跳棒、不换角色、不调模型。
 */
import type { CandidateStatus, CandidateCanWrite, CandidateValidityState } from '../contracts/candidate'

export const WRITE_TRIGGER_ACTIONS = ['start', 'defer', 'skip'] as const
export type WriteTriggerAction = typeof WRITE_TRIGGER_ACTIONS[number]

/** 固定原因码（产品 PRD v59 未逐码枚举；这里按边界类目落固定码，不写人话原因）。 */
export const WRITE_TRIGGER_REASONS = [
  'not-pooled',
  'not-gated',
  'gate-failed',
  'rejected',
  'discarded',
  'expired',
  'used',
  'order-exists',
  'unwritable',
  'off-board',
  'no-content',
  'interpretation-pending'
] as const
export type WriteTriggerReason = typeof WRITE_TRIGGER_REASONS[number]

export type WriteTriggerResult =
  | Readonly<{ action: 'start' }>
  | Readonly<{ action: 'defer'; reason: WriteTriggerReason }>
  | Readonly<{ action: 'skip'; reason: WriteTriggerReason }>

export type WriteTriggerCandidate = Readonly<{
  status: CandidateStatus | string
  canWrite?: CandidateCanWrite | string
  writable?: boolean
  validityState?: CandidateValidityState | string
  validUntil?: number
  pickedPostId?: string
  text?: string
  url?: string
  sourceRef?: string
}>

export type WriteTriggerContext = Readonly<{
  nowMs?: number
  /** 同一候选是否已有在编/成稿/已发单（由调用方按已存字段给出）。 */
  hasOrder?: boolean
  /**
   * 热点是否仍在榜；`false` 才算掉榜，`undefined` 表示未核（不据此拦）。
   * §2.39.2/PRD v62：只有自动选材（按钮按分选材、频道 B）传；右键点名与频道 A 命中池内候选不传、不判 off-board。
   */
  onBoard?: boolean
}>

function skipped(reason: WriteTriggerReason): WriteTriggerResult {
  return Object.freeze({ action: 'skip', reason })
}

function deferred(reason: WriteTriggerReason): WriteTriggerResult {
  return Object.freeze({ action: 'defer', reason })
}

/** 热点候选正文段落数：事实行 + 来源/证据行 + 解读（+ 可选发帖理由）；≥3 段视为解读已到。 */
function paragraphCountOf(text: string): number {
  return text.split(/\n\s*\n/u).map((part) => part.trim()).filter((part) => part !== '').length
}

/** 热点候选的事实/证明行结构（不是内容词表：只认平台自己的热榜/证明链接格式）。 */
function looksLikeHotTopicFactOnly(text: string): boolean {
  if (paragraphCountOf(text) >= 3) return false
  return text.includes('币安广场热榜第') || text.includes('/square/hashtag/')
}

export function writeTriggerOf(candidate: WriteTriggerCandidate, context: WriteTriggerContext = {}): WriteTriggerResult {
  if (candidate.status === 'pending_gate') return skipped('not-gated')
  if (candidate.status === 'gate_failed') return skipped('gate-failed')
  if (candidate.status === 'rejected') return skipped('rejected')
  if (candidate.status === 'discarded') return skipped('discarded')
  if (candidate.status === 'expired') return skipped('expired')
  if (candidate.status === 'used') return skipped('used')
  if (candidate.status === 'picked') return skipped('order-exists')
  if (candidate.status !== 'pooled') return skipped('not-pooled')

  if (candidate.canWrite !== undefined && candidate.canWrite !== 'writable') return skipped('unwritable')
  if (candidate.validityState === 'gone') return skipped('expired')
  if (candidate.validUntil !== undefined && context.nowMs !== undefined && candidate.validUntil <= context.nowMs) {
    return skipped('expired')
  }
  if (candidate.writable === false) return skipped('unwritable')
  if (candidate.pickedPostId !== undefined && candidate.pickedPostId.trim() !== '') return skipped('order-exists')
  if (context.hasOrder === true) return skipped('order-exists')
  if (context.onBoard === false) return skipped('off-board')

  const text = candidate.text ?? ''
  const url = candidate.url ?? ''
  if (text.trim() === '' && url.trim() === '') return skipped('no-content')

  // 热点先到、worthy 解读未到：等补写再起，不先起全套写手/评论。
  if ((candidate.sourceRef ?? '').startsWith('square-hot-topic:') && looksLikeHotTopicFactOnly(text)) {
    return deferred('interpretation-pending')
  }
  return Object.freeze({ action: 'start' })
}
