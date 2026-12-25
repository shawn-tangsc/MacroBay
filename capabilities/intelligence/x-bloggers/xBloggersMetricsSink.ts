import { bloggerMetricsPostKey } from '../contracts/bloggerMetrics'
import type { XBloggerPost } from './xBloggersParser'

export type XBloggersMetricsObservation = Readonly<{
  postKey: string
  postId: string
  handle: string
  url: string
  postedAt: string
  observedAt: string
  source: 'media' | 'status'
  counts: unknown
}>

export type XBloggersMetricsPort = Readonly<{
  record: (observation: XBloggersMetricsObservation) => void
  rotationCandidates: (input: Readonly<{
    postedFromIso: string
    postedToIso: string
    beforeObservedAt: string
    limit?: number
  }>) => readonly Readonly<{ postKey: string; postId: string }>[]
}>

let port: XBloggersMetricsPort | undefined

/** 运行时装上采样写口/补点候选读口（用例也用它注入假实现）；未接时采样与补点都跳过。 */
export function setXBloggersMetricsPort(next: XBloggersMetricsPort | undefined): void {
  port = next
}

export function configuredXBloggersMetricsPort(): XBloggersMetricsPort | undefined {
  return port
}

/**
 * 每轮每个解析出的帖记一次观察（`/media` 在去重/parserVersion 跳过之前调用，`/status` 同样）。
 * 写库失败只记具名内部日志，不抛给采集——下一轮自然补，不造伪样本、不写 0。
 */
export function recordXBloggerObservation(input: Readonly<{
  post: XBloggerPost
  source: 'media' | 'status'
  observedAt: string
}>): void {
  if (port === undefined) return
  const { post } = input
  try {
    port.record({
      postKey: bloggerMetricsPostKey(post.id),
      postId: post.id,
      handle: post.handle,
      url: post.url,
      postedAt: post.postedAt,
      observedAt: input.observedAt,
      source: input.source,
      counts: post.metrics ?? {}
    })
  } catch (error) {
    console.warn(JSON.stringify({
      marker: 'mi.x-bloggers.metrics',
      postKey: bloggerMetricsPostKey(post.id),
      source: input.source,
      reason: error instanceof Error ? error.message : String(error)
    }))
  }
}
