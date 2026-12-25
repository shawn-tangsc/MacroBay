import {
  hotTopicProofOfRecord,
  type EnsureHotTopicProofInput,
  type EnsureHotTopicProofResult,
  type HotTopicProof,
  type HotTopicProofRecord
} from '../contracts/hotTopicProof'
import type { SquareHotTopicsNewTopic, SquareHotTopicsNewTopicLedgerRow } from '../contracts/hotTopicsNewArrivalSentences'
import { NEW_HOT_TOPICS_DEFAULT_WINDOW_MS } from './newHotTopicsRead'
import { marketInfoOfState } from './hotTopicMarketInfo'
import type { SquareHotTopicTopicState } from './squareHotTopicsStore'
import type { createSquareHotTopicsProofStore } from './squareHotTopicsProofStore'
import {
  HOT_TOPIC_PROOF_CLAIM_LEASE_MS,
  HOT_TOPIC_PROOF_MAX_PER_ROUND,
  HOT_TOPIC_PROOF_MAX_ATTEMPTS,
  attemptHotTopicProof,
  type HotTopicProofAttemptDeps
} from './squareHotTopicsProof'

/**
 * 热点数据证明的运行时接线（#85）：采集 seed pending、分类后执行证明轮、旧账本一次性补证。
 * 复用现有 30 分钟热点 job 的 process；不新增 job/定时器；不占青尾 bot 车道/不经过模型。
 */
export type HotTopicProofRuntimeStore = Readonly<{
  proofs: ReturnType<typeof createSquareHotTopicsProofStore>
  listTopicStates: () => readonly SquareHotTopicTopicState[]
  listNewTopics: () => readonly SquareHotTopicsNewTopicLedgerRow[]
  insertNewTopics: (input: { capturedAt: string; items: readonly SquareHotTopicsNewTopic[] }) => readonly SquareHotTopicsNewTopicLedgerRow[]
}>

/**
 * 采集成功后只建证明 `pending`（不立即写 `square_hot_topic_new`）：只对当前榜不在账本的
 * 真新话题 seed；旧账本行由证明轮里的 `seedLegacyLedgerProofs` 一次性补证。
 */
export function seedNewTopicProofsOnCapture(input: Readonly<{
  store: Pick<HotTopicProofRuntimeStore, 'proofs' | 'listTopicStates' | 'listNewTopics'>
  capturedAt: string
}>): number {
  const ledgerSlugs = new Set(input.store.listNewTopics().map(row => row.slug))
  const items = input.store.listTopicStates()
    .filter(state => !ledgerSlugs.has(state.slug))
    .map(state => ({
      slug: state.slug,
      topicTag: state.topicTag,
      topicUrl: state.topicUrl,
      rank: state.rank,
      ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
      firstSeenAt: state.firstSeenAt,
      capturedAt: input.capturedAt
    }))
  return input.store.proofs.seedPendingOnCapture(items)
}

export type HotTopicProofRoundResult = Readonly<{ attempted: number; proven: number; eligible: number }>

function eligibilityPredicate(
  store: Pick<HotTopicProofRuntimeStore, 'listTopicStates' | 'listNewTopics'>,
  nowIso: string
): (topic: Readonly<{ slug: string; marketInfo?: boolean; firstSeenAt: string }>) => boolean {
  const states = store.listTopicStates()
  const currentSlugs = new Set(states.map(state => state.slug))
  const notifiedSlugs = new Set(
    store.listNewTopics().filter(row => row.notifiedAt !== undefined).map(row => row.slug)
  )
  const nowMs = Date.parse(nowIso)
  return (topic) => {
    if (topic.marketInfo !== true) return false
    if (!currentSlugs.has(topic.slug)) return false
    const seenMs = Date.parse(topic.firstSeenAt)
    if (!Number.isFinite(seenMs) || !Number.isFinite(nowMs) || nowMs - seenMs > NEW_HOT_TOPICS_DEFAULT_WINDOW_MS) return false
    if (notifiedSlugs.has(topic.slug)) return false
    return true
  }
}

export async function processPendingHotTopicProofs(input: Readonly<{
  store: HotTopicProofRuntimeStore
  now: () => string
  searchWeb?: HotTopicProofAttemptDeps['searchWeb']
  isWebSearchProviderReady?: HotTopicProofAttemptDeps['isWebSearchProviderReady']
  fetchPage?: HotTopicProofAttemptDeps['fetchPage']
  timeoutMs?: number
  limit?: number
  runId?: string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): Promise<HotTopicProofRoundResult> {
  const nowIso = input.now()
  const proofStore = input.store.proofs
  const runId = input.runId ?? `hot-topic-proof:${nowIso}`
  proofStore.seedLegacyLedgerProofs({ now: nowIso, runId })
  const states = input.store.listTopicStates()
  proofStore.applyMarketInfo(
    states.map(state => ({ slug: state.slug, marketInfo: marketInfoOfState(state) })),
    nowIso
  )
  const isEligible = eligibilityPredicate(input.store, nowIso)
  const currentSlugs = new Set(states.map(state => state.slug))
  const nowMs = Date.parse(nowIso)
  const due = proofStore.listProofsDue({ now: nowIso, limit: input.limit ?? HOT_TOPIC_PROOF_MAX_PER_ROUND })
  let attempted = 0
  let proven = 0
  let eligible = 0
  for (const record of due) {
    const token = randomUUID()
    const claimed = proofStore.claimProofForAttempt(record.slug, {
      token, now: input.now(), leaseMs: HOT_TOPIC_PROOF_CLAIM_LEASE_MS
    })
    if (claimed === undefined) continue
    attempted += 1
    const nextRaw = await attemptHotTopicProof(claimed, {
      now: input.now,
      ...(input.searchWeb === undefined ? {} : { searchWeb: input.searchWeb }),
      ...(input.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: input.isWebSearchProviderReady }),
      ...(input.fetchPage === undefined ? {} : { fetchPage: input.fetchPage }),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      isEligible
    })
    const next: HotTopicProofRecord = nextRaw.state === 'proven'
      ? { ...nextRaw, eligible: eligibilityPredicate(input.store, input.now())(nextRaw) }
      : nextRaw
    const saved = proofStore.saveProofIfClaimed(next, token)
    if (!saved) {
      input.log?.('warn', 'Square hot topics proof claim lost', {
        marker: 'mi.square-hot-topics.proof', runId, slug: next.slug, state: next.state, reason: 'claim-lost'
      })
      continue
    }
    let proof: HotTopicProof | undefined
    if (next.state === 'proven') {
      proven += 1
      proof = hotTopicProofOfRecord(next)
      if (next.eligible === true && proof !== undefined) {
        eligible += 1
        input.store.insertNewTopics({
          capturedAt: next.firstSeenAt,
          items: [{
            slug: next.slug,
            topicTag: next.topicTag,
            topicUrl: next.topicUrl,
            rank: next.rank,
            ...(next.discussingCount === undefined ? {} : { discussingCount: next.discussingCount }),
            marketInfo: true
          }]
        })
      }
    }
    input.log?.('info', 'Square hot topics proof', {
      marker: 'mi.square-hot-topics.proof',
      runId,
      slug: next.slug,
      state: next.state,
      attempts: next.attempts,
      errorCode: next.lastErrorCode ?? null,
      providerId: next.providerId ?? null,
      query: next.query ?? null,
      fetchedAt: next.proofFetchedAt ?? null,
      eligible: next.eligible ?? null,
      ...(next.state === 'proven' && next.eligible === false
        ? { dropped: !currentSlugs.has(next.slug), outsideWindow: (() => {
          const seenMs = Date.parse(next.firstSeenAt)
          return !Number.isFinite(seenMs) || !Number.isFinite(nowMs) || nowMs - seenMs > NEW_HOT_TOPICS_DEFAULT_WINDOW_MS
        })() }
        : {})
    })
    void proof
  }
  return { attempted, proven, eligible }
}

/**
 * 旧未采用候选一次性补证口（#85 §5.2）：按 slug 取得/复用同一 `square_hot_topic_proof`。
 * 已有 proven 直接复用（不看 eligible）；unproven/exhausted/filtered 直接返回；
 * 无 proof 行时按旧账本行（如存在）或候选传入信息建 pending 并执行一次；unavailable 按既有 30 分钟退避，
 * 未到 next_attempt_at 不搜；provider 未接/未就绪不搜索、不加 attempts。
 */
export async function ensureHotTopicProofForBackfill(input: Readonly<{
  store: HotTopicProofRuntimeStore
  request: EnsureHotTopicProofInput
  now: () => string
  searchWeb?: HotTopicProofAttemptDeps['searchWeb']
  isWebSearchProviderReady?: HotTopicProofAttemptDeps['isWebSearchProviderReady']
  fetchPage?: HotTopicProofAttemptDeps['fetchPage']
  timeoutMs?: number
  runId?: string
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
}>): Promise<EnsureHotTopicProofResult> {
  const nowIso = input.now()
  const proofStore = input.store.proofs
  let record = proofStore.getProof(input.request.slug)
  if (record === undefined) {
    const ledgerRow = input.store.listNewTopics().find(row => row.slug === input.request.slug)
    const metadata = ledgerRow === undefined
      ? input.request
      : {
          topicTag: ledgerRow.topicTag,
          topicUrl: ledgerRow.topicUrl,
          rank: ledgerRow.rank,
          ...(ledgerRow.discussingCount === undefined ? {} : { discussingCount: ledgerRow.discussingCount }),
          firstSeenAt: ledgerRow.firstCapturedAt
        }
    record = proofStore.ensurePendingForBackfill({
      slug: input.request.slug,
      topicTag: metadata.topicTag,
      topicUrl: metadata.topicUrl,
      rank: metadata.rank,
      ...(metadata.discussingCount === undefined ? {} : { discussingCount: metadata.discussingCount }),
      firstSeenAt: metadata.firstSeenAt,
      now: nowIso,
      ...(input.runId === undefined ? {} : { backfillRunId: input.runId })
    })
  }
  const provenProof = (value: HotTopicProofRecord) => hotTopicProofOfRecord(value)
  if (record.state === 'proven') {
    const proof = provenProof(record)
    return proof === undefined ? { state: 'unavailable', reason: 'proof-shape-invalid' } : { state: 'proven', proof }
  }
  if (record.state === 'unproven' || record.state === 'exhausted' || record.state === 'filtered') {
    return { state: record.state }
  }
  if (record.marketInfo === false) return { state: 'filtered' }
  if (record.marketInfo !== true) return { state: 'unavailable', reason: 'market-info-undecided' }
  if (record.state === 'unavailable' && record.attempts >= HOT_TOPIC_PROOF_MAX_ATTEMPTS) {
    return { state: 'exhausted' }
  }
  if (record.state === 'unavailable' && record.nextAttemptAt !== undefined) {
    const nextMs = Date.parse(record.nextAttemptAt)
    const nowMs = Date.parse(nowIso)
    if (Number.isFinite(nextMs) && Number.isFinite(nowMs) && nextMs > nowMs) {
      return { state: 'unavailable', reason: record.lastErrorCode ?? 'retry-later' }
    }
  }
  const isEligible = eligibilityPredicate(input.store, nowIso)
  const token = randomUUID()
  const claimed = proofStore.claimProofForAttempt(record.slug, {
    token, now: input.now(), leaseMs: HOT_TOPIC_PROOF_CLAIM_LEASE_MS
  })
  if (claimed === undefined) {
    const latest = proofStore.getProof(record.slug)
    if (latest?.state === 'proven') {
      const proof = hotTopicProofOfRecord(latest)
      return proof === undefined ? { state: 'unavailable', reason: 'proof-shape-invalid' } : { state: 'proven', proof }
    }
    if (latest !== undefined && (latest.state === 'unproven' || latest.state === 'exhausted' || latest.state === 'filtered')) {
      return { state: latest.state }
    }
    return { state: 'unavailable', reason: 'proof-claim-busy' }
  }
  const nextRaw = await attemptHotTopicProof(claimed, {
    now: input.now,
    ...(input.searchWeb === undefined ? {} : { searchWeb: input.searchWeb }),
    ...(input.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: input.isWebSearchProviderReady }),
    ...(input.fetchPage === undefined ? {} : { fetchPage: input.fetchPage }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    isEligible
  })
  const next: HotTopicProofRecord = nextRaw.state === 'proven'
    ? { ...nextRaw, eligible: eligibilityPredicate(input.store, input.now())(nextRaw) }
    : nextRaw
  const saved = proofStore.saveProofIfClaimed(next, token)
  if (!saved) return { state: 'unavailable', reason: 'proof-claim-lost' }
  input.log?.('info', 'Hot topic proof backfill ensure', {
    marker: 'mi.square-hot-topics.proof',
    runId: input.runId ?? `hot-topic-proof-backfill:${nowIso}`,
    slug: next.slug,
    state: next.state,
    attempts: next.attempts,
    errorCode: next.lastErrorCode ?? null,
    query: next.query ?? null,
    fetchedAt: next.proofFetchedAt ?? null,
    eligible: next.eligible ?? null
  })
  if (next.state === 'proven') {
    const proof = provenProof(next)
    return proof === undefined ? { state: 'unavailable', reason: 'proof-shape-invalid' } : { state: 'proven', proof }
  }
  if (next.state === 'unproven' || next.state === 'exhausted' || next.state === 'filtered') {
    return { state: next.state }
  }
  return { state: 'unavailable', reason: next.lastErrorCode ?? 'unavailable' }
}
import { randomUUID } from 'node:crypto'
