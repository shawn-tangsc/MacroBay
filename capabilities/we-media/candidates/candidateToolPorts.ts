import type { CandidateDetail, CandidateGateConclusion, CandidateReadContext, CandidateStatus } from '../contracts/candidate'
import type { CandidateContextInput, CandidateContextResult } from '../contracts/candidateContext'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateDiscardResult,
  CandidateEnrichInput,
  CandidateEnrichResult,
  CandidatePoolDeleteResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'
import {
  currentCandidateJobPort,
  requestCandidateGate,
  requestCandidateScore,
  requestCandidateTimeliness
} from './candidateJobPorts'
import type { CandidateDirectPickResult } from '../store/candidateDirectPick'
import type { AutoPickCandidate, AutoPickSelection } from '../store/candidateAutoPick'
import type { ScoreBatchResult } from '../store/candidateBackfill'
import type { TimelinessBatchResult } from '../store/candidateTimeliness'
import type { ActiveBloggerCandidateRef } from '../store/candidateWithdraw'
import type { BloggerGrowthAlertCandidate, BloggerGrowthAlertRecord } from '../store/candidateGrowthAlert'
import type {
  HotTopicProofBackfillSnapshot,
  HotTopicProofBackfillTarget
} from '../store/candidateHotTopicBackfill'
import { scoreTotalOf, validateScoreDims } from '../store/candidateScore'
import {
  candidateHighScoreNoticeOf,
  type CandidateHighScoreNotificationDraft
} from '../notifications/candidateHighScoreNotice'
import {
  SNAKE_STREAM_ACTOR, appendWeMediaStreamLine, shortTitleOf, streamDashOf
} from './streamLines'

/** 候选工具（S3）用到的唯一写口/读口；由 `wirePostBoard` 在打开帖子库后接线。 */
export type CandidateToolPort = Readonly<{
  submitCandidate: (input: CandidateSubmitInput) => CandidateSubmitResult
  enrichCandidate: (input: CandidateEnrichInput) => CandidateEnrichResult
  discardCandidate: (input: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: 'agent' | 'user' | 'module' | 'system' }>) => CandidateDiscardResult
  /** §9.53 用户右键删除专用写口（只允许可见未过期 pooled）。 */
  discardPooledCandidateByUser: (candidateId: string) => CandidatePoolDeleteResult
  decideCandidate: (input: CandidateDecideInput) => CandidateDecideResult
  retryCandidate: (input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string; decidedByKind?: 'agent' | 'module' | 'user' | 'system' }>) => CandidateRetryResult
  candidateDetail: (id: string, context?: CandidateReadContext) => CandidateDetail | null
  candidateContext: (input: CandidateContextInput, context?: CandidateReadContext) => CandidateContextResult
  /** 候选当前状态与初读会话（read/decide 只认本次会话的待初读候选）。 */
  gateStateOf: (candidateId: string) => Readonly<{ status: CandidateStatus; gateSessionId?: string }> | undefined
  /** §9.12：候选卡右键用户点名直起单（不读不写 pickPass）。 */
  pickCandidateDirect: (input: Readonly<{ candidateId: string; reason?: string }>) => CandidateDirectPickResult
  /** §9.13.3：按钮按分自动挑选的唯一排序读口。 */
  selectAutoPickCandidates: (context?: CandidateReadContext) => readonly AutoPickCandidate[]
  autoPickSelection: (context?: CandidateReadContext) => AutoPickSelection
  /** §9.13.5 补评工具 score_post_candidates 的写口。 */
  scoreCandidatesByBatch: (input: Readonly<{ batchId?: unknown; scores?: unknown }>) => ScoreBatchResult
  /** §9.17 现有池一次性时效复评（expire/keep）。 */
  reviewCandidatesByBatch: (input: Readonly<{ batchId?: unknown; verdicts?: unknown }>) => TimelinessBatchResult
  /** §9.14 频道 A：素材按 itemId/规范化 URL 查当前素材池可写未过期候选。 */
  findChannelPoolCandidate: (input: Readonly<{ itemId?: string; url?: string }>) => string | undefined
  /** §9.14 当前 gate accept 结论。 */
  candidateGateConclusion: (candidateId: string) => CandidateGateConclusion | undefined
  attachPickedPost: (input: Readonly<{ postId: string; candidateIds: readonly string[] }>) => number
  openPostForCandidate: (input: Readonly<{ id: string; originRef: string; originKind?: 'candidate' | 'reader' }>) => 'opened' | 'existing'
  releasePickedCandidatesByPost: (postId: string) => number
  rollbackPick: (input: Readonly<{ candidateIds: readonly string[] }>) => number
  closePostWithoutPublish: (input: Readonly<{ postId: string; state: 'discarded' }>) => 'updated' | 'absent'
  listActiveBloggerCandidateRefs: () => readonly ActiveBloggerCandidateRef[]
  withdrawBloggerCandidates: (input: Readonly<{ sourceRefs: readonly string[]; reason: string }>) => readonly string[]
  listValueWithdrawnBloggerCandidateRefs: () => readonly ActiveBloggerCandidateRef[]
  restoreBloggerCandidates: (input: Readonly<{ sourceRefs: readonly string[] }>) => readonly string[]
  findBloggerGrowthAlertCandidate: (sourceRef: string) => BloggerGrowthAlertCandidate | undefined
  hasBloggerGrowthAlert: (postKey: string) => boolean
  recordBloggerGrowthAlert: (input: BloggerGrowthAlertRecord) => boolean
  pruneBloggerGrowthAlerts: (nowMs: number) => number
  listHotTopicProofBackfillTargets: () => readonly HotTopicProofBackfillTarget[]
  snapshotHotTopicProofBackfill: (candidateIds: readonly string[]) => HotTopicProofBackfillSnapshot
  /** §9.48.3 高分候选推送端口（由 wirePostAskBotWorkflow 经 wirePostBoard 注入；未接线/失败只日志）。 */
  notifyCandidateHighScore?: (draft: CandidateHighScoreNotificationDraft) => Promise<unknown> | void
  /** §9.61.4 热点掉榜主动移出（榜可核且非 stale 时的当前榜 slug 集合）；只动 pooled。 */
  discardOffBoardHotTopicCandidates: (input: Readonly<{ onBoardSlugs: readonly string[] }>) => readonly string[]
}>

let currentPort: CandidateToolPort | undefined

export function setCandidateToolPort(port: CandidateToolPort | undefined): void {
  currentPort = port
}

export function currentCandidateToolPort(): CandidateToolPort | undefined {
  return currentPort
}

export function createCandidateToolPort(port: CandidateToolPort): CandidateToolPort {
  return Object.freeze({
    submitCandidate: (input) => {
      const result = port.submitCandidate(input)
      // 新入池才入队初读；幂等重复（同 idempotencyKey）不重复入队。
      if (result.ok && !result.idempotent) requestCandidateGate()
      return result
    },
    // 补写不触达状态机；仅 rejected 热点的 worthy 一次性再初读会在成功时入队初读一次。
    enrichCandidate: (input) => {
      const result = port.enrichCandidate(input)
      if (result.ok && result.requeued === true) requestCandidateGate()
      if (result.ok && result.updated) {
        // §9.37.3 内容变更可能使旧分失效/重新入池 → 待评/待复评集合变化时事件入队。
        requestCandidateScore()
        requestCandidateTimeliness()
        appendWeMediaStreamLine({
          actorKey: SNAKE_STREAM_ACTOR, actionKey: 'recheck', resultKey: 'recheck',
          resultParams: { title: shortTitleOf(input.title ?? input.text) }
        })
      }
      return result
    },
    decideCandidate: (input) => {
      const result = port.decideCandidate(input)
      // 入池只进池：不自动挑选/叫醒/生成（生成必须用户手动触发）。
      // 同会话幂等重放（idempotent:true）不再叫 gate、也不重复写初评流水。
      if (result.ok && result.idempotent !== true) {
        const jobPort = currentCandidateJobPort()
        // §9.37.2 有 pending 才有下一次：判完最后一条不再入队空跑。
        if (jobPort === undefined || jobPort.hasPendingGate()) requestCandidateGate()
        requestCandidateScore()
        requestCandidateTimeliness()
        const detail = port.candidateDetail(input.candidateId)
        const title = shortTitleOf(detail?.title ?? detail?.text)
        if (input.outcome === 'accept') {
          const validated = validateScoreDims(input.score)
          const score = detail?.score?.total ?? (validated.ok ? scoreTotalOf(validated.dims) : undefined)
          if (result.poolAdmission === 'dropped') {
            appendWeMediaStreamLine({
              actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateDropped',
              resultParams: { title }
            })
          } else {
            appendWeMediaStreamLine({
              actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateAccept',
              resultParams: { title, score: score ?? streamDashOf() }
            })
          }
        } else if (input.outcome === 'reject') {
          appendWeMediaStreamLine({
            actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateReject',
            resultParams: { title }
          })
        } else if (input.outcome === 'failed') {
          appendWeMediaStreamLine({
            actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateFailed',
            resultParams: { title }, failure: true
          })
        }
      }
      if (result.ok) dispatchCandidateHighScoreNotice(port, input.candidateId, result, input)
      return result
    },
    retryCandidate: (input) => {
      const result = port.retryCandidate(input)
      if (result.ok) requestCandidateGate()
      return result
    },
    candidateDetail: (id, context) => port.candidateDetail(id, context),
    candidateContext: (input, context) => port.candidateContext(input, context),
    gateStateOf: (candidateId) => port.gateStateOf(candidateId),
    pickCandidateDirect: (input) => {
      const result = port.pickCandidateDirect(input)
      if (result.ok) {
        requestCandidateScore()
        requestCandidateTimeliness()
      }
      return result
    },
    selectAutoPickCandidates: (context) => port.selectAutoPickCandidates(context),
    autoPickSelection: (context) => port.autoPickSelection(context),
    scoreCandidatesByBatch: (input) => {
      const result = port.scoreCandidatesByBatch(input)
      if (result.ok) {
        requestCandidateScore()
        appendWeMediaStreamLine({
          actorKey: SNAKE_STREAM_ACTOR, actionKey: 'score', resultKey: 'scoreBatch',
          resultParams: { n: result.scored }
        })
      }
      return result
    },
    reviewCandidatesByBatch: (input) => {
      const result = port.reviewCandidatesByBatch(input)
      if (result.ok) {
        const verdicts = Array.isArray(input.verdicts) ? input.verdicts : []
        let kept = 0
        for (const entry of verdicts) {
          if (entry === null || typeof entry !== 'object') continue
          const record = entry as Record<string, unknown>
          const candidateId = typeof record.candidateId === 'string' ? record.candidateId : undefined
          if (record.action === 'expire' && candidateId !== undefined) {
            const detail = port.candidateDetail(candidateId)
            appendWeMediaStreamLine({
              actorKey: SNAKE_STREAM_ACTOR, actionKey: 'timeliness', resultKey: 'timelinessExpire',
              resultParams: { title: shortTitleOf(detail?.title ?? detail?.text) }
            })
          } else if (record.action === 'keep') {
            kept += 1
          }
        }
        if (kept > 0) {
          appendWeMediaStreamLine({
            actorKey: SNAKE_STREAM_ACTOR, actionKey: 'timeliness', resultKey: 'timelinessKeep',
            resultParams: { n: kept }
          })
        }
        requestCandidateTimeliness()
      }
      return result
    },
    findChannelPoolCandidate: (input) => port.findChannelPoolCandidate(input),
    candidateGateConclusion: (candidateId) => port.candidateGateConclusion(candidateId),
    attachPickedPost: (input) => port.attachPickedPost(input),
    openPostForCandidate: (input) => port.openPostForCandidate(input),
    releasePickedCandidatesByPost: (postId) => {
      const released = port.releasePickedCandidatesByPost(postId)
      if (released > 0) {
        requestCandidateScore()
        requestCandidateTimeliness()
      }
      return released
    },
    rollbackPick: (input) => {
      const released = port.rollbackPick(input)
      if (released > 0) {
        requestCandidateScore()
        requestCandidateTimeliness()
      }
      return released
    },
    closePostWithoutPublish: (input) => port.closePostWithoutPublish(input),
    listActiveBloggerCandidateRefs: () => port.listActiveBloggerCandidateRefs(),
    withdrawBloggerCandidates: (input) => port.withdrawBloggerCandidates(input),
    listValueWithdrawnBloggerCandidateRefs: () => port.listValueWithdrawnBloggerCandidateRefs(),
    restoreBloggerCandidates: (input) => {
      const restored = port.restoreBloggerCandidates(input)
      if (restored.length > 0) {
        requestCandidateScore()
        requestCandidateTimeliness()
      }
      return restored
    },
    findBloggerGrowthAlertCandidate: (sourceRef) => port.findBloggerGrowthAlertCandidate(sourceRef),
    hasBloggerGrowthAlert: (postKey) => port.hasBloggerGrowthAlert(postKey),
    recordBloggerGrowthAlert: (input) => port.recordBloggerGrowthAlert(input),
    pruneBloggerGrowthAlerts: (nowMs) => port.pruneBloggerGrowthAlerts(nowMs)
    , discardCandidate: (input) => port.discardCandidate(input)
    , discardPooledCandidateByUser: (candidateId) => port.discardPooledCandidateByUser(candidateId)
    , listHotTopicProofBackfillTargets: () => port.listHotTopicProofBackfillTargets()
    , discardOffBoardHotTopicCandidates: (input) => port.discardOffBoardHotTopicCandidates(input)
    , snapshotHotTopicProofBackfill: (candidateIds) => port.snapshotHotTopicProofBackfill(candidateIds)
    , ...(port.notifyCandidateHighScore === undefined ? {} : { notifyCandidateHighScore: port.notifyCandidateHighScore })
  })
}

/** §9.48.3：仅首次 gate accept 且实际入池、fresh 总分 ≥85、why/headline/source 齐全才异步推一次。 */
function dispatchCandidateHighScoreNotice(
  port: CandidateToolPort,
  candidateId: string,
  result: Extract<CandidateDecideResult, { ok: true }>,
  input: CandidateDecideInput
): void {
  if (input.outcome !== 'accept' || result.idempotent === true || result.firstGateDecision !== true
    || result.status !== 'pooled' || result.poolAdmission === 'dropped') return
  let detail
  try {
    detail = port.candidateDetail(candidateId)
  } catch (error) {
    console.warn(JSON.stringify({
      marker: 'candidate-high-score-skipped', candidateId, reason: 'candidate-unavailable',
      message: error instanceof Error ? error.message : String(error)
    }))
    return
  }
  if (detail === null) {
    console.warn(JSON.stringify({ marker: 'candidate-high-score-skipped', candidateId, reason: 'candidate-unavailable' }))
    return
  }
  const decisions = Array.isArray(detail.decisions) ? detail.decisions : []
  const gateAccept = [...decisions].reverse().find((decision) => decision.kind === 'gate' && decision.outcome === 'accept')
  const score = detail.scoreFresh === false
    ? undefined
    : (typeof gateAccept?.scoreTotal === 'number' ? gateAccept.scoreTotal : detail.score?.total)
  const why = (detail.validityReason ?? gateAccept?.reason ?? '').trim()
  const notice = candidateHighScoreNoticeOf({
    candidateId,
    pool: detail.pool,
    ...(score === undefined ? {} : { score }),
    ...(detail.title === undefined ? {} : { title: detail.title }),
    text: detail.text ?? '',
    ...(detail.sourceLabel === undefined ? {} : { sourceLabel: detail.sourceLabel }),
    providerLabel: detail.providerLabel,
    ...(why === '' ? {} : { why }),
    occurredAt: new Date(detail.judgedAt ?? Date.now()).toISOString()
  })
  if (!notice.ok) {
    if (notice.reason === 'below-threshold') return
    console.warn(JSON.stringify({ marker: 'candidate-high-score-skipped', candidateId, reason: notice.reason }))
    return
  }
  const notify = port.notifyCandidateHighScore
  if (notify === undefined) {
    console.warn(JSON.stringify({ marker: 'candidate-high-score-skipped', candidateId, reason: 'not-wired' }))
    return
  }
  // 异步 fire-and-forget：不阻断 decide 返回、不改候选状态/分数；失败只记具名日志、不重试不轮询。
  void Promise.resolve().then(() => notify(notice.draft)).catch((error: unknown) => {
    console.warn(JSON.stringify({
      marker: 'candidate-high-score-submit-failed',
      candidateId,
      message: error instanceof Error ? error.message : String(error)
    }))
  })
}

/**
 * 重启孤儿收口（工作记录已标失败之后）：把 publish_post 在编行移出 drafting（discarded → not-published），
 * 并把 picked 候选按当前有效期回 pooled/expired（留痕）；非候选单/非 picked 一律不动。
 */
function settleCandidateOrdersOf(workKeys: readonly string[]): number {
  const port = currentPort
  if (port === undefined) return 0
  let released = 0
  for (const workKey of new Set(workKeys)) {
    try {
      port.closePostWithoutPublish({ postId: workKey, state: 'discarded' })
      released += port.releasePickedCandidatesByPost(workKey)
    } catch {
      // 一条收不了不挡后面；工作记录那一侧已留失败标记。
    }
  }
  return released
}

/** §9.42 自动 failed 终态的副作用（幂等）：关闭未成稿的在编行，并按现有规则释放 picked 候选。 */
export function settleFailedPostOrderEffects(workKey: string): number {
  return settleCandidateOrdersOf([workKey])
}

/** 重启孤儿收口：与普通 failed 共用同一份幂等副作用。 */
export function settleOrphanedCandidateOrders(workKeys: readonly string[]): number {
  return settleCandidateOrdersOf(workKeys)
}
