/**
 * 续单改稿的产品侧装配（用户 2026-12-15 授权「续单允许复用生成流程」）。
 *
 * 把两件事接起来：
 * ```
 * revise_post 发完读者原话（平台侧）
 *   → 这里起一段：盯同一个群（room-progress）→ 等到审稿结论「发」
 *   → 同一条记录追加第 N+1 版（payload 记读者原话与版本号）→ 可选推送
 * ```
 * 边界：不新建群、不新起一单、不碰普通生成那条路；读不到群就继续等，超时如实回，不写假版本。
 */
import { groupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import {
  setPostReviseRunner,
  type PostReviseRunner
} from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import { allAgentRoles } from '../../../contracts/agentRoles'
import type { WorkLogStore } from '../store/workLogStore'
import { runPostRevise } from './postGenerationRevise'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

export function wirePostRevise(input: Readonly<{
  workLog: Pick<WorkLogStore, 'detail' | 'appendWorkLog'>
  log?: LogFn
  /** 推送一次改版；不接就不推（工具回执如实说明）。 */
  pushRevision?: (payload: Readonly<{ version: number; title: string; body: string; workKey: string; roomName?: string }>) => Promise<void>
  pollMs?: number
  timeoutMs?: number
}>): void {
  const runner: PostReviseRunner = async ({ workKey, feedback }) => {
    const detail = input.workLog.detail(workKey)
    const latest = detail.items.at(-1)
    if (latest === undefined) return { ok: false, detail: '这一单的记录查不到了' }
    const roomId = textOf(latest.detailRef.roomId)
    if (roomId === '') return { ok: false, detail: '这一单的记录里没有群，续改要新开一单' }
    const roomName = textOf(latest.detailRef.groupName)
    const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
    const post = typeof payload.post === 'object' && payload.post !== null ? payload.post as Record<string, unknown> : {}
    const plan = typeof payload.plan === 'object' && payload.plan !== null ? payload.plan as Record<string, unknown> : {}
    const previousTitle = textOf(post.title)
    const previousBody = textOf(post.body)
    // 审稿人固定巳蛇：与生成线同源，不手写死。
    const reviewerName = allAgentRoles.find((role) => role.agentId === 'zodiac-snake')?.title ?? ''
    const rooms = groupTaskRooms()
    if (rooms === undefined) return { ok: false, detail: '宿主房间客户端没接线，盯不了群' }
    const outcome = await runPostRevise(
      {
        workKey, roomId, feedback, version: latest.revision, previousTitle, previousBody,
        ...(textOf(plan.writer) === '' ? {} : { writerName: textOf(plan.writer) }),
        ...(reviewerName === '' ? {} : { reviewerName })
      },
      {
        readRoom: async (id) => {
          const progress = await rooms.progress(id)
          if (!progress.ok) return null
          const rows: { speaker: string; text: string; at: string }[] = []
          for (const entry of progress.value) {
            for (const row of entry.replies) {
              const record = typeof row === 'object' && row !== null ? row as Record<string, unknown> : {}
              const kind = record.kind
              if (typeof kind === 'string' && kind !== '') continue
              const text = textOf(record.text)
              if (text.trim() === '') continue
              rows.push({ speaker: textOf(record.name), text, at: textOf(record.time) })
            }
          }
          return rows
        },
        appendVersion: ({ version, title, body, review }) => {
          const at = new Date().toISOString()
          input.workLog.appendWorkLog({
            workKey,
            revision: version,
            actorKey: latest.actorKey,
            eventKind: latest.eventKind === 'ai-action' ? 'ai-action' : latest.eventKind,
            status: 'succeeded',
            occurredAt: latest.occurredAt,
            recordedAt: at,
            titleKey: latest.titleKey,
            titleParams: latest.titleParams as never,
            detailRef: { ...latest.detailRef },
            payload: {
              ...payload,
              // 读者原话逐字进记录（零处理），版本号一并记下。
              reader: { message: feedback },
              revise: { version, readerFeedback: feedback, review, ofVersion: latest.revision },
              // 改版推送是第二轴：有出口就记「已交给通知系统、结果未知」，不改终态。
              ...(input.pushRevision === undefined
                ? {}
                : { delivery: { state: 'unconfirmed', channel: 'phone', at, reason: 'revision-push' } }),
              post: { ...(typeof payload.post === 'object' && payload.post !== null ? payload.post : {}), title, body }
            }
          } as never)
        },
        ...(input.pushRevision === undefined ? {} : {
          pushRevision: async ({ version, title, body }) => {
            await input.pushRevision?.({ version, title, body, workKey, ...(roomName === '' ? {} : { roomName }) })
          }
        }),
        // 平台主动叫醒审稿：写手改完只贴在群里、没 @ 审稿时也不至于停住（2026-12-15 真机）。
        wakeReviewer: async ({ text }) => {
          const posted = await rooms.postMessage({ sessionId: roomId, text })
          if (!posted.ok) input.log?.('warn', 'post-revise-wake-post-failed', { reason: posted.reason })
        },
        ...(input.pollMs === undefined ? {} : { pollMs: input.pollMs }),
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
        log: (event, fields) => input.log?.('info', event, fields)
      }
    )
    return outcome.ok ? { ok: true, version: outcome.version } : { ok: false, detail: outcome.detail }
  }
  setPostReviseRunner(runner)
}
