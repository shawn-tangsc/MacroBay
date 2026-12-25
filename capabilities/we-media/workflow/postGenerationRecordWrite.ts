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
import { readDshSessionUsage } from '@platform/ai/agent/capabilities/runtime'

import type { PostWorkLogAppendPort, PostWorkLogStorePort } from '../contracts/workLogPort'
import { appendMergedVersion } from '../contracts/versionedAppend'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '@platform/agent-hall'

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
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): number | undefined {
  const at = new Date().toISOString()
  /**
   * 群任务收口时按房间会话（每次任务新建的独立 session）汇总整单真实用量：
   * 同一条记录多次写终态也每次都读整段、不累加；读不到就写 `tokensUnavailable: true`（不补 0）。
   */
  const tokenFields: Readonly<Record<string, unknown>> = input.status === 'running' || input.run.roomId === ''
    ? {}
    : (() => {
      const usage = readDshSessionUsage(input.run.roomId)
      return usage === undefined
        ? { tokens: undefined, tokensUnavailable: true }
        : { tokens: usage, tokensUnavailable: undefined }
    })()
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
    } as never, (latest) => ({
      // 别人写的键先摆着，本流程自己的字段盖自己的那部分。
      ...(latest ?? {}),
      ...input.payload,
      ...tokenFields
    }), {
      fallbackRevision: input.revision,
      log: (event: string, fields?: Record<string, unknown>) => input.log?.('warn', event, fields)
    })
  } catch (error) {
    input.log?.('warn', 'post-generation-record-failed', { message: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}
