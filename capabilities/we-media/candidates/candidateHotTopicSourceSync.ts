import type { JobContext } from '@platform/jobs'

import type { PostCandidateSourceReadPort } from '../contracts/candidateSourcePort'
import type { CandidateEnrichInput, CandidateEnrichResult } from '../contracts/candidateWrite'
import {
  newHotTopicCandidateOf,
  worthyCandidateOf,
  worthyEnrichedTextOf
} from './candidateSourceMapping'

export type JobLog = Pick<JobContext, 'log'>
export type SubmitFn = (candidate: Record<string, unknown>) => Promise<unknown> | unknown
export type EnrichFn = (input: CandidateEnrichInput) => CandidateEnrichResult | undefined
export type SubmitOutcome = 'added' | 'duplicate' | 'enriched' | 'skipped' | 'failed'
export type Counts = Record<SubmitOutcome, number>

/** 新上榜热点默认窗口：近 24 小时；单轮上限 50（申猴读口默认与上限同值）。 */
export const CANDIDATE_NEW_HOT_TOPIC_WINDOW_MS = 24 * 60 * 60 * 1_000
export const CANDIDATE_NEW_HOT_TOPIC_LIMIT = 50

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined
}

export async function submitOne(
  candidate: Record<string, unknown>,
  source: string,
  submit: SubmitFn,
  log: JobLog['log']
): Promise<SubmitOutcome> {
  try {
    const record = recordOf(await submit(candidate))
    if (record?.ok === true) return record.idempotent === true ? 'duplicate' : 'added'
    await log({
      level: 'warn',
      message: 'candidate source: submit rejected',
      metadata: {
        source,
        reason: typeof record?.reason === 'string' ? record.reason : 'unknown',
        ...(typeof record?.detail === 'string' ? { detail: record.detail } : {})
      }
    })
    return 'failed'
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: submit failed',
      metadata: { source, message: error instanceof Error ? error.message : String(error) }
    })
    return 'failed'
  }
}

export async function runItems<T>(
  items: readonly T[],
  map: (item: T) => Record<string, unknown> | undefined,
  skipMetadata: (item: T) => Record<string, unknown>,
  skipMessage: string,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts
): Promise<void> {
  for (const item of items) {
    const candidate = map(item)
    if (candidate === undefined) {
      await log({ level: 'info', message: skipMessage, metadata: skipMetadata(item) })
      continue
    }
    counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
  }
}

export async function syncNewHotTopics(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts,
  nowMs: number
): Promise<void> {
  const reader = port.readNewHotTopics
  if (typeof reader !== 'function') {
    await log({
      level: 'warn',
      message: 'candidate source: new hot topics unavailable',
      metadata: { reason: 'not-wired' }
    })
    return
  }
  const since = new Date(nowMs - CANDIDATE_NEW_HOT_TOPIC_WINDOW_MS).toISOString()
  let feed: Awaited<ReturnType<NonNullable<PostCandidateSourceReadPort['readNewHotTopics']>>>
  try {
    feed = await reader({ since, limit: CANDIDATE_NEW_HOT_TOPIC_LIMIT })
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: new hot topics read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (feed.state === 'unavailable') {
    await log({
      level: 'warn',
      message: 'candidate source: new hot topics unavailable',
      metadata: { reason: feed.reason ?? 'unknown' }
    })
    return
  }
  if (feed.state === 'empty') return
  await runItems(
    feed.items, newHotTopicCandidateOf, (item) => ({ slug: item.slug }),
    'candidate source: new hot topic incomplete, skipped', submit, log, counts
  )
}

export async function syncWorthy(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  enrich: EnrichFn,
  log: JobLog['log'],
  counts: Counts
): Promise<void> {
  let view: Awaited<ReturnType<PostCandidateSourceReadPort['readWorthyTopics']>>
  try {
    view = await port.readWorthyTopics()
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: worthy topics read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (view.state === 'unavailable') {
    await log({
      level: 'warn',
      message: 'candidate source: worthy topics unavailable',
      metadata: { reason: view.reason ?? 'unknown' }
    })
    return
  }
  if (view.state === 'empty') return
  if (view.stale === true) {
    await log({
      level: 'info',
      message: 'candidate source: worthy topics stale, skipped',
      metadata: { capturedAt: view.capturedAt, items: view.items.length }
    })
    return
  }
  for (const item of view.items) {
    const candidate = worthyCandidateOf(item)
    if (candidate === undefined) {
      await log({ level: 'info', message: 'candidate source: worthy item incomplete, skipped', metadata: { slug: item.slug } })
      continue
    }
    const slug = item.slug.trim()
    const enrichedText = worthyEnrichedTextOf(item)
    const proof = item.proof
    if (proof === undefined) continue
    const patch: CandidateEnrichInput = {
      idempotencyKey: `hot-topic:${slug}`,
      sourceRef: `square-hot-topic:${slug}`,
      ...(enrichedText === undefined ? {} : { text: enrichedText }),
      url: proof.sourceUrl,
      title: item.topicTag.trim(),
      sourceLabel: item.topicTag.trim(),
      // §9.61.4 回榜不复活：热点终态一律不再 requeue。
    }
    let result: CandidateEnrichResult | undefined
    try {
      result = await enrich(patch)
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: candidate enrich failed',
        metadata: { slug, message: error instanceof Error ? error.message : String(error) }
      })
      counts.failed += 1
      continue
    }
    if (result === undefined) {
      if (item.proofEligible !== true) {
        await log({
          level: 'info',
          message: 'candidate source: worthy item not eligible for new candidate, skipped',
          metadata: { slug, proofEligible: item.proofEligible ?? false }
        })
        counts.skipped += 1
        continue
      }
      counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
      continue
    }
    if (result.ok) {
      counts[result.updated ? 'enriched' : 'duplicate'] += 1
      continue
    }
    if (result.reason === 'not-found') {
      if (item.proofEligible !== true) {
        await log({
          level: 'info',
          message: 'candidate source: worthy item not eligible for new candidate, skipped',
          metadata: { slug, proofEligible: item.proofEligible ?? false }
        })
        counts.skipped += 1
        continue
      }
      counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
      continue
    }
    if (result.reason === 'not-enrichable') {
      await log({
        level: 'info',
        message: 'candidate source: candidate terminal, skipped',
        metadata: { slug, ...(result.currentStatus === undefined ? {} : { status: result.currentStatus }) }
      })
      counts.skipped += 1
      continue
    }
    await log({
      level: 'warn',
      message: 'candidate source: candidate enrich rejected',
      metadata: { slug, reason: result.reason, ...(result.detail === undefined ? {} : { detail: result.detail }) }
    })
    counts.failed += 1
  }
}
