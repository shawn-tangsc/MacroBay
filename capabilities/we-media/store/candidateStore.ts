import type { DatabaseSync } from 'node:sqlite'

import type {
  CandidateBoardData,
  CandidateBoardInput,
  CandidateDetail,
  CandidateGateConclusion,
  CandidateReadContext,
  CandidateStatus
} from '../contracts/candidate'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateDiscardResult,
  CandidateEnrichInput,
  CandidateEnrichResult,
  CandidateExpireResult,
  CandidatePoolDeleteResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import { readCandidateBoard, readCandidateDetail } from './candidateRead'
import { readCandidateContext } from './candidateContext'
import type { CandidateContextInput, CandidateContextResult } from '../contracts/candidateContext'
import {
  claimNextPendingGate,
  claimNextPendingGates,
  failGateCandidate,
  gateStateOf,
  hasPendingGate,
  inFlightGateId,
  sweepTimedOutGates,
  type GateTimeoutSweep
} from './candidateGate'
import {
  decideCandidate,
  discardCandidate,
  discardPooledCandidateByUser,
  expireCandidates,
  retryCandidate,
  submitCandidate
} from './candidateWrite'
import { enrichCandidate } from './candidateEnrich'
import {
  listActiveBloggerCandidateRefs,
  listValueWithdrawnBloggerCandidateRefs,
  restoreBloggerCandidates,
  withdrawBloggerCandidates,
  type ActiveBloggerCandidateRef
} from './candidateWithdraw'
import {
  attachPickedPost,
  markCandidatesUsedByPost,
  releasePickedCandidatesByPost,
  rollbackPick
} from './candidatePick'
import { pickCandidateDirect, type CandidateDirectPickResult } from './candidateDirectPick'
import { autoPickSelection, selectAutoPickCandidates, type AutoPickCandidate, type AutoPickSelection } from './candidateAutoPick'
import { candidateGateConclusion, findChannelPoolCandidate } from './candidateChannel'
import {
  activeScoreBatch,
  createScoreBatch,
  discardScoreBatch,
  expireScoreBatches,
  hasUnscoredCandidates,
  pendingScoreCandidates,
  scoreCandidatesByBatch,
  type ActiveScoreBatch,
  type PendingScoreCandidate,
  type ScoreBatchCandidate,
  type ScoreBatchResult
} from './candidateBackfill'
import {
  activeTimelinessBatch,
  createTimelinessBatch,
  discardTimelinessBatch,
  hasPendingTimelinessCandidates,
  pendingTimelinessCandidates,
  reviewCandidatesByBatch,
  type ActiveTimelinessBatch,
  type PendingTimelinessCandidate,
  type TimelinessBatchCandidate,
  type TimelinessBatchResult
} from './candidateTimeliness'
import { closePostWithoutPublishRow, markPostReadyRow, openPostRow, setPostStateRow } from './publishBoardOpenedPost'
import {
  findCandidateBySourceRef,
  hasBloggerGrowthAlert,
  pruneBloggerGrowthAlerts,
  recordBloggerGrowthAlert,
  type BloggerGrowthAlertCandidate,
  type BloggerGrowthAlertRecord
} from './candidateGrowthAlert'
import {
  applyPoolTrim,
  hasPoolOverCap,
  poolTrimPlan,
  type PoolTrimPlan
} from './candidatePoolCap'
import {
  listHotTopicProofBackfillTargets,
  snapshotHotTopicProofBackfill,
  type HotTopicProofBackfillSnapshot,
  type HotTopicProofBackfillTarget
} from './candidateHotTopicBackfill'
import { discardOffBoardHotTopicCandidates } from './candidateHotTopicOffBoard'

/** 候选两池/详情/写口/初读作业共用的帖子库端口（与发帖三表同一连接、同一服务时钟）。 */
export type CandidateStorePort = Readonly<{
  /** 候选两池只读（S2，服务时钟派生 validityState；读口不含已过期）。 */
  candidateBoard: (input?: CandidateBoardInput, context?: CandidateReadContext) => CandidateBoardData
  /** 候选详情只读（任意状态；不存在 = null）。 */
  candidateDetail: (id: string, context?: CandidateReadContext) => CandidateDetail | null
  /** 初评/挑选只读同题上下文（池/在编/已发分页，§9.10.1）。 */
  candidateContext: (input: CandidateContextInput, context?: CandidateReadContext) => CandidateContextResult
  /** S3 入池唯一写口（pending_gate + submit 留痕；幂等）。 */
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  /** §13 来源同步窄写口：仅 pending_gate/pooled 补写展示字段；不改状态/decision/占用。 */
  enrichCandidate: (input: CandidateEnrichInput) => CandidateEnrichResult
  /** S3 初判决定（CAS pending_gate；shape 校验）。 */
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  /** S3 丢弃/作废（只允许未成单候选）。 */
  discardCandidate: (input: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: 'agent' | 'user' | 'module' | 'system' }>) => CandidateDiscardResult
  /** §9.53 用户右键删除专用入口（只允许可见未过期 pooled → discarded；picked/expired/gone 不写）。 */
  discardPooledCandidateByUser: (candidateId: string) => CandidatePoolDeleteResult
  /** S3 判定未成重试（gate_failed → pending_gate）。 */
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string; decidedByKind?: 'agent' | 'module' | 'user' | 'system' }>) => CandidateRetryResult
  /** S3 到期移出（pooled 且 valid_until <= now → expired + decision expire）。 */
  expireCandidates: () => CandidateExpireResult
  /** S3 初读占用：当前被占用（gate_session_id 非空）的待初读候选 id。 */
  inFlightGateId: () => string | undefined
  /** S3 初读 FIFO 占用最老一条待初读（CAS + gate_session_id）；没有返回 null。 */
  claimNextPendingGate: (sessionId: string) => Readonly<{ candidate: CandidateDetail; attempts: number }> | null
  /** §9.37.2 一次原子领取最多 N 条最老待初读，每条各自 gateSessionId。 */
  claimNextPendingGates: (sessionIds: readonly string[]) => readonly Readonly<{ sessionId: string; candidate: CandidateDetail; attempts: number }>[]
  /** S3 初读运行失败（图片读不到/叫醒失败/超时）→ gate_failed + decision(gate, failed)。 */
  failGateCandidate: (input: Readonly<{ candidateId: string; reason: string; sessionId?: string }>) => boolean
  /** S3 初读占用超时清扫（未到上限释放占用重排 pending_gate 并留 retry 痕迹；达到上限才 gate_failed(timeout)）。 */
  sweepTimedOutGates: (timeoutMs: number) => GateTimeoutSweep
  /** 候选当前状态与初读会话（read/decide 校验 gateSessionId）。 */
  gateStateOf: (candidateId: string) => Readonly<{ status: CandidateStatus; gateSessionId?: string }> | undefined
  /** 有没有未占用的 pending_gate（expiry 作业自愈积压用）。 */
  hasPendingGate: () => boolean
  /** §9.12 候选卡右键用户点名直起单：不读不写 pickPass，CAS pooled+writable+未过期→picked。 */
  pickCandidateDirect: (input: Readonly<{ candidateId: string; reason?: string }>) => CandidateDirectPickResult
  /** §9.13.3 按钮按分自动挑选的唯一排序读口（只出 fresh 分、两池合并、未评不参与）。 */
  selectAutoPickCandidates: (context?: CandidateReadContext) => readonly AutoPickCandidate[]
  /** §9.13.3 按钮一次取数（baseCount + fresh 排序列）。 */
  autoPickSelection: (context?: CandidateReadContext) => AutoPickSelection
  /** §9.13.5 补评：交分（一次性批次；全量通过才写分）。 */
  scoreCandidatesByBatch: (input: Readonly<{ batchId?: unknown; scores?: unknown }>) => ScoreBatchResult
  /** §9.17 现有池一次性时效复评：待复评候选（最老事件/来源/入池优先）。 */
  pendingTimelinessCandidates: (limit?: number, maxChars?: number) => readonly PendingTimelinessCandidate[]
  hasPendingTimelinessCandidates: () => boolean
  activeTimelinessBatch: () => ActiveTimelinessBatch | undefined
  createTimelinessBatch: (input: Readonly<{ batchId: string; items: readonly TimelinessBatchCandidate[]; createdAt: number; expiresAt: number }>) => void
  discardTimelinessBatch: (batchId: string) => void
  reviewCandidatesByBatch: (input: Readonly<{ batchId?: unknown; verdicts?: unknown }>) => TimelinessBatchResult
  /** §9.14 频道 A：素材按 itemId/规范化 URL 查当前素材池可写未过期候选。 */
  findChannelPoolCandidate: (input: Readonly<{ itemId?: string; url?: string }>) => string | undefined
  /** §9.14 当前 gate accept 结论（起单时原样读出，不重算）。 */
  candidateGateConclusion: (candidateId: string) => CandidateGateConclusion | undefined
  /** §9.13.5 补评 job：待补评候选（pooled+writable+未过期+有正文/链接+缺分/过期分）。 */
  pendingScoreCandidates: (limit?: number, maxChars?: number) => readonly PendingScoreCandidate[]
  hasUnscoredCandidates: () => boolean
  activeScoreBatch: () => ActiveScoreBatch | undefined
  createScoreBatch: (input: Readonly<{ batchId: string; items: readonly ScoreBatchCandidate[]; createdAt: number; expiresAt: number }>) => void
  discardScoreBatch: (batchId: string) => void
  expireScoreBatches: () => number
  /** 起单成功后关联候选到 picked_post_id（开单行由调用方另开）。 */
  attachPickedPost: (input: Readonly<{ postId: string; candidateIds: readonly string[] }>) => number
  /** 候选来源订单开单行：originKind='candidate'、originRef=主素材候选 id。 */
  openPostForCandidate: (input: Readonly<{ id: string; originRef: string; originKind?: 'candidate' | 'reader' }>) => 'opened' | 'existing'
  /** 成帖：picked_post_id 指向这一单的候选 → used + decision used。 */
  markCandidatesUsedByPost: (postId: string) => number
  /** 成帖前结束：未过期回 pooled、已过期 expired；used/非 picked 不动。 */
  releasePickedCandidatesByPost: (postId: string) => number
  /** 起单失败补偿：候选回 pooled。 */
  rollbackPick: (input: Readonly<{ candidateIds: readonly string[] }>) => number
  /** 成帖前结束/重启孤儿：把在编订单行移出 drafting（published 行不会被倒退）。 */
  closePostWithoutPublish: (input: Readonly<{ postId: string; state: 'discarded' }>) => 'updated' | 'absent'
  /** §9.34 成稿写口：终审过 → ready（不写 attempt），候选同一步标 used（post-ready）。 */
  markPostReadyOf: (input: Readonly<{ postId: string; title: string; body: string; at?: number }>) => 'ready' | 'already-published' | 'invalid'
  /** §4.5 博主帖价值门槛：候选表里 active 且 sourceRef=x-post:* 的候选。 */
  listActiveBloggerCandidateRefs: () => readonly ActiveBloggerCandidateRef[]
  /** §4.5 按 sourceRef 撤下 active x-post 候选（system 决策留痕，reason 闭集）；返回撤下的候选 id。 */
  withdrawBloggerCandidates: (input: Readonly<{ sourceRefs: readonly string[]; reason: string }>) => readonly string[]
  /** §4.5 已被价值门槛撤下（最后一次决策=blogger-value-drop）的 x-post 候选。 */
  listValueWithdrawnBloggerCandidateRefs: () => readonly ActiveBloggerCandidateRef[]
  /** §4.5 价值判 keep 后恢复原候选（同 id，写 system recheck 决策）；返回恢复的候选 id。 */
  restoreBloggerCandidates: (input: Readonly<{ sourceRefs: readonly string[] }>) => readonly string[]
  /** r55 §6.3: x-post:<id> 找已有候选（没有不新建）；查高增速唤醒账本 / 成功写账本 / 7 天清理。 */
  findBloggerGrowthAlertCandidate: (sourceRef: string) => BloggerGrowthAlertCandidate | undefined
  hasBloggerGrowthAlert: (postKey: string) => boolean
  recordBloggerGrowthAlert: (input: BloggerGrowthAlertRecord) => boolean
  pruneBloggerGrowthAlerts: (nowMs: number) => number
  /** §9.20 两池各 10 条：任一池可见 >10。 */
  hasPoolOverCap: () => boolean
  /** §9.20 一次性整理只读计划（按当前分保留前 10，picked 必留）。 */
  poolTrimPlan: (context?: CandidateReadContext) => PoolTrimPlan
  /** §9.20 应用整理计划（仍 pooled+writable+未过期才丢弃并留痕）。 */
  applyPoolTrim: (plan: PoolTrimPlan) => number
  /** #85 旧热点候选补证：只读 pending_gate/pooled 的 square-hot-topic:% 行。 */
  listHotTopicProofBackfillTargets: () => readonly HotTopicProofBackfillTarget[]
  /** #85 动前完整快照：指定候选全行 + 关联 decision 行（供 0600 备份 JSON 回滚）。 */
  snapshotHotTopicProofBackfill: (candidateIds: readonly string[]) => HotTopicProofBackfillSnapshot
  /** §9.61.4 热点掉榜主动移出：榜可核且非 stale 时传当前榜 slug 集合；只动 pooled。 */
  discardOffBoardHotTopicCandidates: (input: Readonly<{ onBoardSlugs: readonly string[] }>) => readonly string[]
}>

export function createCandidateStorePort(database: DatabaseSync, now: () => number): CandidateStorePort {
  return {
    candidateBoard: (input = {}, context) => readCandidateBoard(database, input, now(), context),
    candidateDetail: (id, context) => readCandidateDetail(database, id, now(), context),
    candidateContext: (input, context) => readCandidateContext(database, input, now(), context),
    submitCandidate: (input) => submitCandidate(database, input, now()),
    enrichCandidate: (input) => enrichCandidate(database, input, now()),
    decideCandidate: (input) => decideCandidate(database, input, now()),
    discardCandidate: (input) => discardCandidate(database, input, now()),
    discardPooledCandidateByUser: (candidateId) => discardPooledCandidateByUser(database, { candidateId }, now()),
    retryCandidate: (input) => retryCandidate(database, input, now()),
    expireCandidates: () => expireCandidates(database, now()),
    inFlightGateId: () => inFlightGateId(database),
    claimNextPendingGate: (sessionId) => {
      const claimed = claimNextPendingGate(database, sessionId, now())
      if (claimed === null) return null
      const candidate = readCandidateDetail(database, claimed.id, now())
      return candidate === null ? null : { candidate, attempts: claimed.attempts }
    },
    claimNextPendingGates: (sessionIds) => {
      const claimed = claimNextPendingGates(database, sessionIds, now())
      const out: Array<Readonly<{ sessionId: string; candidate: CandidateDetail; attempts: number }>> = []
      for (const entry of claimed) {
        const candidate = readCandidateDetail(database, entry.claim.id, now())
        if (candidate !== null) out.push(Object.freeze({ sessionId: entry.sessionId, candidate, attempts: entry.claim.attempts }))
      }
      return Object.freeze(out)
    },
    failGateCandidate: (input) => failGateCandidate(database, input, now()),
    sweepTimedOutGates: (timeoutMs) => sweepTimedOutGates(database, timeoutMs, now()),
    gateStateOf: (candidateId) => gateStateOf(database, candidateId),
    hasPendingGate: () => hasPendingGate(database),
    pickCandidateDirect: (input) => pickCandidateDirect(database, input, now()),
    selectAutoPickCandidates: (context) => selectAutoPickCandidates(database, now(), context),
    autoPickSelection: (context) => autoPickSelection(database, now(), context),
    scoreCandidatesByBatch: (input) => scoreCandidatesByBatch(database, input, now()),
    pendingTimelinessCandidates: (limit, maxChars) => pendingTimelinessCandidates(database, now(), limit, maxChars),
    hasPendingTimelinessCandidates: () => hasPendingTimelinessCandidates(database, now()),
    activeTimelinessBatch: () => activeTimelinessBatch(database, now()),
    createTimelinessBatch: (input) => createTimelinessBatch(database, input),
    discardTimelinessBatch: (batchId) => discardTimelinessBatch(database, batchId, now()),
    reviewCandidatesByBatch: (input) => reviewCandidatesByBatch(database, input, now()),
    findChannelPoolCandidate: (input) => findChannelPoolCandidate(database, input, now()),
    candidateGateConclusion: (candidateId) => candidateGateConclusion(database, candidateId),
    pendingScoreCandidates: (limit, maxChars) => pendingScoreCandidates(database, now(), limit, maxChars),
    hasUnscoredCandidates: () => hasUnscoredCandidates(database, now()),
    activeScoreBatch: () => activeScoreBatch(database, now()),
    createScoreBatch: (input) => createScoreBatch(database, input),
    discardScoreBatch: (batchId) => discardScoreBatch(database, batchId, now()),
    expireScoreBatches: () => expireScoreBatches(database, now()),
    attachPickedPost: (input) => attachPickedPost(database, input.postId, input.candidateIds, now()),
    openPostForCandidate: (input) => openPostRow(database, {
      id: input.id, at: now(), originRef: input.originRef, originKind: input.originKind ?? 'candidate'
    }),
    markCandidatesUsedByPost: (postId) => markCandidatesUsedByPost(database, postId, now()),
    releasePickedCandidatesByPost: (postId) => releasePickedCandidatesByPost(database, postId, now()),
    rollbackPick: (input) => rollbackPick(database, input, now()),
    closePostWithoutPublish: (input) => closePostWithoutPublishRow(database, input.postId, now()),
    markPostReadyOf: (input) => {
      const result = markPostReadyRow(database, {
        postId: input.postId, title: input.title, body: input.body, at: input.at ?? now()
      })
      if (result === 'ready') markCandidatesUsedByPost(database, input.postId, input.at ?? now(), { outcome: 'post-ready', decidedBy: 'post-ready' })
      return result
    },
    listActiveBloggerCandidateRefs: () => listActiveBloggerCandidateRefs(database),
    withdrawBloggerCandidates: (input) => withdrawBloggerCandidates(database, input, now()),
    listValueWithdrawnBloggerCandidateRefs: () => listValueWithdrawnBloggerCandidateRefs(database),
    restoreBloggerCandidates: (input) => restoreBloggerCandidates(database, input, now()),
    findBloggerGrowthAlertCandidate: (sourceRef) => findCandidateBySourceRef(database, sourceRef),
    hasBloggerGrowthAlert: (postKey) => hasBloggerGrowthAlert(database, postKey),
    recordBloggerGrowthAlert: (input) => recordBloggerGrowthAlert(database, input),
    pruneBloggerGrowthAlerts: (nowMs) => pruneBloggerGrowthAlerts(database, nowMs),
    hasPoolOverCap: () => hasPoolOverCap(database, now()),
    poolTrimPlan: (context) => poolTrimPlan(database, now(), context),
    applyPoolTrim: (plan) => applyPoolTrim(database, plan, now()),
    listHotTopicProofBackfillTargets: () => listHotTopicProofBackfillTargets(database),
    snapshotHotTopicProofBackfill: (candidateIds) => snapshotHotTopicProofBackfill(database, candidateIds),
    discardOffBoardHotTopicCandidates: (input) => discardOffBoardHotTopicCandidates(database, input, now())
  }
}
