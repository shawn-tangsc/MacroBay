import type { JobContext } from '@platform/jobs'

import {
  currentPostCandidateSourceReadPort,
  type PostCandidateSourceBloggerPost,
  type PostCandidateSourceReadPort,
  type PostCandidateSourceWorthyItem
} from '../contracts/candidateSourcePort'
import { handleSubmitPostCandidate } from './toolHandlers'

type JobLog = Pick<JobContext, 'log'>
type SubmitFn = (candidate: Record<string, unknown>) => Promise<unknown> | unknown
type SubmitOutcome = 'added' | 'duplicate' | 'failed'

export type CandidateSourceSyncDeps = Readonly<{
  port?: PostCandidateSourceReadPort
  submit?: SubmitFn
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

/** 热点 worthy 单条映射（§9.6）：缺 interpretedAt/interpretation 或身份字段的条跳过。 */
export function worthyCandidateOf(item: PostCandidateSourceWorthyItem): Record<string, unknown> | undefined {
  const slug = item.slug.trim()
  const tag = item.topicTag.trim()
  const url = item.topicUrl.trim()
  const interpretation = item.interpretation?.trim() ?? ''
  const interpretedAt = item.interpretedAt?.trim() ?? ''
  if (slug === '' || tag === '' || url === '' || interpretation === '' || interpretedAt === '') return undefined
  return {
    pool: 'material',
    contentKind: 'text',
    text: interpretation,
    title: tag,
    url,
    sourceKind: 'analysis',
    sourceRef: `square-hot-topic:${slug}`,
    sourceLabel: tag,
    submittedBy: 'zodiac-monkey',
    providerKind: 'agent',
    idempotencyKey: `hot-topic:${slug}:${interpretedAt}`
  }
}

/** 博主帖单条映射（§9.6）：unreadable/空正文跳过；标「观点」由 pool:'view' 表达，不硬造 title。 */
export function bloggerCandidateOf(post: PostCandidateSourceBloggerPost): Record<string, unknown> | undefined {
  if (post.textState === 'unreadable') return undefined
  const text = post.text
  const id = post.id.trim()
  const handle = post.handle.trim()
  const url = post.url.trim()
  if (id === '' || handle === '' || url === '' || text.trim() === '') return undefined
  const published = Date.parse(post.postedAt)
  return {
    pool: 'view',
    contentKind: 'text',
    text,
    url,
    sourceKind: 'external',
    sourceRef: `x-post:${id}`,
    sourceLabel: handle.startsWith('@') ? handle : `@${handle}`,
    ...(Number.isFinite(published) ? { sourcePublishedAt: published } : {}),
    submittedBy: 'zodiac-monkey',
    providerKind: 'agent',
    idempotencyKey: `x-post:${id}`
  }
}

async function syncWorthy(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Record<SubmitOutcome, number>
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
      await log({
        level: 'warn',
        message: 'candidate source: worthy item incomplete, skipped',
        metadata: { slug: item.slug }
      })
      continue
    }
    counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
  }
}

async function syncBlogger(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Record<SubmitOutcome, number>
): Promise<void> {
  let feed: Awaited<ReturnType<PostCandidateSourceReadPort['readBloggerPosts']>>
  try {
    feed = await port.readBloggerPosts()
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
  for (const post of feed.items) {
    const candidate = bloggerCandidateOf(post)
    if (candidate === undefined) {
      await log({
        level: 'info',
        message: 'candidate source: blogger post unreadable or empty, skipped',
        metadata: { postId: post.id, textState: post.textState }
      })
      continue
    }
    counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
  }
}

/**
 * `we-media.candidate-source-sync`（interval 5 分钟）：
 * 读申猴热点 worthy 与白名单博主帖，逐条走现有 `submitCandidate` 唯一写口（经工具 handler）。
 * - 热点 worthy：available 且非 stale，pool=material；缺 interpretedAt/interpretation 跳过；
 * - 博主帖：available 全量（不按价格影响/lead 筛），pool=view；unreadable/空正文跳过；
 * - 读口未接线/unavailable 记 warn 不写（读不到不是空）；empty 无动作；
 * - 单条失败只记日志不阻断其它；入池由现有 gate 请求路径入队初读，不直接叫醒、不跳过初读。
 */
export async function runCandidateSourceSyncJob(context: JobLog, deps: CandidateSourceSyncDeps = {}): Promise<void> {
  const port = deps.port ?? currentPostCandidateSourceReadPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate source: port not wired' })
    return
  }
  const submit: SubmitFn = deps.submit ?? ((candidate) => handleSubmitPostCandidate(candidate))
  const counts: Record<SubmitOutcome, number> = { added: 0, duplicate: 0, failed: 0 }
  await syncWorthy(port, submit, context.log, counts)
  await syncBlogger(port, submit, context.log, counts)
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
