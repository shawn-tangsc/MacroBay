/**
 * 生成帖子这条线**写下一版**的那一处（2026-12-15 从 `postGenerationWorkflow` 抽出）。
 *
 * 为什么单独一份：同一份 work_key 有多个写者（生成工作流、改版 runner、监看回写、兜底收口、
 * 频道上下文／投递结果）。各自用自己内存里的快照重拼整份 payload 时，后写的一版会把别人刚写的键
 * 冲掉——2026-12-15 真机：改版记下的 `reviseChannel` 被仍在跑的工作流冲掉，第 28 版审过了发不回频道。
 *
 * 这里只做一件事：把本流程自己的 payload 交给 `appendMergedVersion`，由它**在写这一刻**读库里
 * 最新一版、保留别人的键、更新自己的那部分，版本号取最新 +1 并在撞号时重读重试。
 * 业务字段怎么算仍归调用方（这里不判内容、不改原文）。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import type { PostWorkLogAppendPort, PostWorkLogStorePort } from '../contracts/workLogPort'
import { appendMergedVersion, appendNextVersion } from '../contracts/versionedAppend'
import { tokenPatchOf, tokenStepsOf } from '../contracts/postTokenFields'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '@platform/agent-hall'
import { persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'
import { effectivePostForRecordWriteOf } from '../contracts/postGenerationPost'

function deliveryIsPublished(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const state = (value as Record<string, unknown>).state
  return state === 'sent' || state === 'unconfirmed'
}

export function appendRunVersion(input: Readonly<{
  workLog: PostWorkLogAppendPort & Partial<Pick<PostWorkLogStorePort, 'detail'>>
  run: GroupTaskRun
  revision: number
  status: 'running' | 'succeeded' | 'failed' | 'refused'
  object: string
  /** 素材条目 id（回查用；没有就空串）。 */
  newsItemId: string
  actorKey: string
  titleKey: string
  /** 本流程这一版要写的整份 payload（`payloadOf` 的结果）。 */
  payload: Readonly<Record<string, unknown>>
  /** §9.35 只有发布写回/成稿写口可带；终态、送达记账等普通写者不带。 */
  postAuthority?: 'publish' | 'ready'
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): number | undefined {
  const at = new Date().toISOString()
  try {
    return appendMergedVersion(input.workLog, {
      workKey: input.run.workKey,
      revision: input.revision,
      actorKey: input.actorKey,
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      streamLine: false,
      status: unifiedWriteStatusOf(input.status),
      occurredAt: at,
      recordedAt: at,
      titleKey: input.titleKey,
      titleParams: { object: input.object },
      detailRef: {
        groupName: input.run.roomName,
        ...(input.run.roomId === '' ? {} : { roomId: input.run.roomId }),
        newsItemId: input.newsItemId
      }
    } as never, (latest) => {
      const latestPayload = (latest ?? {}) as Record<string, unknown>
      // token 字段在**写这一刻**的 merge 回调里算：回调拿到的 latest 才是最新一版，
      // 不会用写前旧快照把并发写者刚写入的真实 tokens 盖成 unavailable。
      const tokenFields: Readonly<Record<string, unknown>> = input.status === 'running' || input.run.roomId === ''
        ? {}
        : tokenPatchOf(latestPayload, input.run.roomId, input.run.steps.map((step) => ({ index: step.index, actor: step.actor, at: step.at })))
      // 别人写的键先摆着，本流程自己的字段盖自己的那部分。
      const merged: Record<string, unknown> = {
        ...latestPayload,
        ...input.payload,
        ...tokenFields
      }
      // §9.23/§9.35：有效成品保护——发布写回/成稿写口带 postAuthority；普通写者（含带 delivery sent 的终态记账）
      // 不得用交接话/空值或新快照回盖已发布/已有有效成品。
      const published = persistedPostPublishedOf(input.run.workKey)
      const publishedNow = published !== undefined || wasPostPublishedOf(input.run.workKey)
      const effectivePost = effectivePostForRecordWriteOf({
        latestPost: latestPayload.post,
        incomingPost: input.payload.post,
        publishedPost: published?.post,
        published: publishedNow,
        ...(input.postAuthority === undefined ? {} : { authority: input.postAuthority })
      })
      if (effectivePost === undefined) delete merged.post
      else merged.post = effectivePost
      // 已发布后终态合并的 delivery 不被空值覆盖：最新版已 sent/unconfirmed 保留，否则用持久已发布。
      if (publishedNow && !deliveryIsPublished(input.payload.delivery)) {
        if (deliveryIsPublished(latestPayload.delivery)) merged.delivery = latestPayload.delivery
        else if (published !== undefined) {
          merged.delivery = {
            state: published.status,
            channel: 'phone',
            ...(published.at !== undefined ? { at: new Date(published.at).toISOString() } : {})
          }
        }
      }
      return merged
    }, {
      fallbackRevision: input.revision,
      log: (event: string, fields?: Record<string, unknown>) => input.log?.('warn', event, fields)
    })
  } catch (error) {
    input.log?.('warn', 'post-generation-record-failed', { message: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}

/**
 * 收口后一次延迟 token 补写（§9.36.7，2026-12-26）：只刷新 tokens/byMember/steps/tokensReason +
 * `tokensRefreshedAt`，其余继承最新版（status/detail/post/delivery 不动、不写 postAuthority）；无变化不写。
 */
export function refreshTerminalTokensOf(input: Readonly<{
  workLog: PostWorkLogAppendPort & Partial<Pick<PostWorkLogStorePort, 'detail'>>
  run: GroupTaskRun
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): boolean {
  if (input.workLog.detail === undefined) return false
  let latest: ReturnType<PostWorkLogStorePort['detail']>['items'][number] | undefined
  try {
    latest = input.workLog.detail(input.run.workKey).items.at(-1)
  } catch {
    return false
  }
  if (latest === undefined) return false
  const base = (latest.payload ?? {}) as Record<string, unknown>
  const fields = tokenPatchOf(base, input.run.roomId, tokenStepsOf(base))
  const before = { tokens: base.tokens, tokensUnavailable: base.tokensUnavailable, tokensReason: base.tokensReason }
  const after = { tokens: fields.tokens, tokensUnavailable: fields.tokensUnavailable, tokensReason: fields.tokensReason }
  if (JSON.stringify(before) === JSON.stringify(after)) return false
  const at = new Date().toISOString()
  try {
    appendNextVersion(input.workLog, {
      workKey: input.run.workKey,
      revision: latest.revision + 1,
      actorKey: latest.actorKey,
      eventKind: latest.eventKind,
      streamLine: false,
      status: latest.status,
      occurredAt: at,
      recordedAt: at,
      titleKey: latest.titleKey,
      titleParams: latest.titleParams as Readonly<Record<string, string | number | boolean | null>>,
      detailRef: latest.detailRef as Readonly<Record<string, unknown>>,
      payload: { ...base, ...fields, tokensRefreshedAt: at }
    } as never, { log: (event: string, fields?: Record<string, unknown>) => input.log?.('warn', event, fields) })
    return true
  } catch (error) {
    input.log?.('warn', 'post-token-refresh-failed', { message: error instanceof Error ? error.message : String(error) })
    return false
  }
}
