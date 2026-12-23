import type { JobContext } from '@platform/jobs'

import {
  currentPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import { bloggerCandidateOf, newsCandidateOf, worthyCandidateOf } from './candidateSourceMapping'
import { handleSubmitPostCandidate } from './toolHandlers'

type JobLog = Pick<JobContext, 'log'>
type SubmitFn = (candidate: Record<string, unknown>) => Promise<unknown> | unknown
type SubmitOutcome = 'added' | 'duplicate' | 'failed'
type Counts = Record<SubmitOutcome, number>

/** 新闻素材只取最近 24 小时内发布且已判读落库的（产品定稿 §2.10.3；可调）。 */
export const CANDIDATE_NEWS_WINDOW_MS = 24 * 60 * 60 * 1_000

export type CandidateSourceSyncDeps = Readonly<{
  port?: PostCandidateSourceReadPort
  submit?: SubmitFn
  /** 用例注入：计算新闻 24h 窗口起点（默认 Date.now）。 */
  now?: () => number
}>

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined
}

async function submitOne(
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

async function runItems<T>(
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

async function syncWorthy(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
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
  await runItems(
    view.items, worthyCandidateOf, (item) => ({ slug: item.slug }),
    'candidate source: worthy item incomplete, skipped', submit, log, counts
  )
}

async function syncBlogger(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts
): Promise<void> {
  let cursor: string | undefined
  const seen = new Set<string>()
  for (;;) {
    let feed: Awaited<ReturnType<PostCandidateSourceReadPort['readBloggerPosts']>>
    try {
      feed = await port.readBloggerPosts(cursor === undefined ? undefined : { cursor })
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: blogger posts read failed',
        metadata: { message: error instanceof Error ? error.message : String(error) }
      })
      return
    }
    if (feed.state === 'unavailable') {
      await log({
        level: 'warn',
        message: 'candidate source: blogger posts unavailable',
        metadata: { reason: feed.reason ?? 'unknown' }
      })
      return
    }
    if (feed.state === 'empty') return
    await runItems(
      feed.items, bloggerCandidateOf, (post) => ({ postId: post.id, textState: post.textState }),
      'candidate source: blogger post unreadable or empty, skipped', submit, log, counts
    )
    const next = feed.nextCursor?.trim() ?? ''
    if (next === '' || seen.has(next)) return
    seen.add(next)
    cursor = next
  }
}

async function syncNews(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts,
  nowMs: number
): Promise<void> {
  const reader = port.readNewsMaterials
  if (typeof reader !== 'function') {
    await log({
      level: 'warn',
      message: 'candidate source: news materials unavailable',
      metadata: { reason: 'not-wired' }
    })
    return
  }
  const since = new Date(nowMs - CANDIDATE_NEWS_WINDOW_MS).toISOString()
  let cursor: string | undefined
  const seen = new Set<string>()
  for (;;) {
    let view: Awaited<ReturnType<PostCandidateSourceReadPort['readNewsMaterials']>>
    try {
      view = await reader({ since, ...(cursor === undefined ? {} : { cursor }) })
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: news materials read failed',
        metadata: { message: error instanceof Error ? error.message : String(error) }
      })
      return
    }
    if (view.state === 'unavailable') {
      await log({
        level: 'warn',
        message: 'candidate source: news materials unavailable',
        metadata: { reason: view.reason ?? 'unknown' }
      })
      return
    }
    if (view.state === 'empty') return
    await runItems(
      view.items, newsCandidateOf, (item) => ({ itemId: item.itemId }),
      'candidate source: news material incomplete, skipped', submit, log, counts
    )
    const next = view.nextCursor?.trim() ?? ''
    if (next === '' || seen.has(next)) return
    seen.add(next)
    cursor = next
  }
}

/**
 * `we-media.candidate-source-sync`（interval 5 分钟）：
 * 读申猴热点 worthy、白名单博主帖（游标翻完）、24h 已判读新闻素材（游标翻完），
 * 逐条走现有 `submitCandidate` 唯一写口（经工具 handler）。
 * - 热点 worthy：available 非 stale，pool=material、contentKind=link；幂等 hot-topic:<slug>（终身一次）；
 * - 博主帖：available 全量（不筛价格影响/lead），pool 暂保持 view；游标翻页取全；
 * - 新闻素材：readNewsMaterials 未落地/unavailable 记 warn 不写；since=now-24h，游标翻页取全；
 * - 单条失败只记日志不阻断；入池由现有 gate 请求路径入队初读（新入池才入队，重复不重复入队）。
 */
export async function runCandidateSourceSyncJob(context: JobLog, deps: CandidateSourceSyncDeps = {}): Promise<void> {
  const port = deps.port ?? currentPostCandidateSourceReadPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate source: port not wired' })
    return
  }
  const submit: SubmitFn = deps.submit ?? ((candidate) => handleSubmitPostCandidate(candidate))
  const counts: Counts = { added: 0, duplicate: 0, failed: 0 }
  const nowMs = (deps.now ?? Date.now)()
  await syncWorthy(port, submit, context.log, counts)
  await syncBlogger(port, submit, context.log, counts)
  await syncNews(port, submit, context.log, counts, nowMs)
  if (counts.added + counts.duplicate + counts.failed > 0) {
    await context.log({
      level: 'info',
      message: 'candidate source: sync run finished',
      metadata: { ...counts }
    })
  }
}

export async function handleCandidateSourceSyncJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateSourceSyncJob(context)
}
