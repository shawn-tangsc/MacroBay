import type { SquareHotTopicTopicState } from '../square-hot-topics/squareHotTopicsStore'
import { marketInfoOfClassification } from './squareHotTopics'
import { NEW_HOT_TOPICS_DEFAULT_WINDOW_MS } from '../square-hot-topics/newHotTopicsRead'
import { hotTopicProofOfRecord, type HotTopicProofRecord } from './hotTopicProof'

/**
 * 热点原文包（#88 §4.1）：一任务一话题一份，纯内存投影。
 * 只从当前话题状态 + #85 证明行 + 当前时刻现算；不调用 search/fetch、不写库、不跨任务缓存。
 */
export type HotTopicSourcePack = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  firstSeenAt?: string
  assembledAt: string
  state: 'available' | 'empty' | 'unavailable' | 'stale'
  reasonCode?: string
  source?: Readonly<{
    name?: string
    url: string
    evidence: string
    evidenceKind: 'fetched-article' | 'search-snippet'
    fetchedAt: string
    publishedAt?: string
  }>
}>

function baseOf(topic: SquareHotTopicTopicState, now: string): Readonly<{
  slug: string; topicTag: string; topicUrl: string; rank: number
  discussingCount?: number; firstSeenAt?: string; assembledAt: string
}> {
  return {
    slug: topic.slug,
    topicTag: topic.topicTag,
    topicUrl: topic.topicUrl,
    rank: topic.rank,
    ...(topic.discussingCount === undefined ? {} : { discussingCount: topic.discussingCount }),
    ...(topic.firstSeenAt === undefined ? {} : { firstSeenAt: topic.firstSeenAt }),
    assembledAt: now
  }
}

function unavailable(topic: SquareHotTopicTopicState, now: string, reasonCode: string): HotTopicSourcePack {
  return Object.freeze({ ...baseOf(topic, now), state: 'unavailable', reasonCode })
}

export function hotTopicSourcePackOf(input: Readonly<{
  topic: SquareHotTopicTopicState
  proofRecord: HotTopicProofRecord | undefined
  now: string
}>): HotTopicSourcePack | undefined {
  const { topic, proofRecord, now } = input
  if (marketInfoOfClassification(topic.classificationJson) === false) return undefined
  const base = baseOf(topic, now)
  if (proofRecord === undefined) return unavailable(topic, now, 'proof-missing')
  if (proofRecord.state === 'proven') {
    const proof = hotTopicProofOfRecord(proofRecord)
    if (proof === undefined) return unavailable(topic, now, 'proof-shape-invalid')
    const fetchedMs = Date.parse(proof.fetchedAt)
    const nowMs = Date.parse(now)
    if (!Number.isFinite(fetchedMs) || !Number.isFinite(nowMs)) return unavailable(topic, now, 'proof-shape-invalid')
    if (nowMs - fetchedMs > NEW_HOT_TOPICS_DEFAULT_WINDOW_MS) {
      return Object.freeze({ ...base, state: 'stale', reasonCode: 'proof-stale' })
    }
    const source = Object.freeze({
      name: proof.sourceName,
      url: proof.sourceUrl,
      evidence: proof.evidence,
      evidenceKind: proof.evidenceKind,
      fetchedAt: proof.fetchedAt,
      ...(proof.publishedAt === undefined ? {} : { publishedAt: proof.publishedAt })
    })
    return Object.freeze({ ...base, state: 'available', source })
  }
  if (proofRecord.state === 'unproven') {
    return Object.freeze({ ...base, state: 'empty', reasonCode: 'proof-unproven' })
  }
  if (proofRecord.state === 'exhausted') {
    return unavailable(topic, now, 'proof-exhausted')
  }
  if (proofRecord.state === 'unavailable') {
    const code = proofRecord.lastErrorCode
    if (code === 'provider-unwired' || code === 'provider-not-ready') {
      return unavailable(topic, now, code)
    }
    return unavailable(topic, now, code !== undefined && code !== 'none' ? `proof-${code}` : 'proof-unavailable')
  }
  if (proofRecord.state === 'pending') return unavailable(topic, now, 'proof-pending')
  if (proofRecord.state === 'filtered') return unavailable(topic, now, 'proof-filtered')
  return unavailable(topic, now, 'proof-missing')
}
