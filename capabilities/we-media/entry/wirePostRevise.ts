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
import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import type { HostRoomClient } from '@platform/ai/agent/capabilities/rooms'
import {
  setPostReviseRunner,
  type PostReviseRunner
} from '@platform/ai/agent/capabilities/postGeneration'

import { weMediaLeadRole } from '../agents/roles'
import { postAgentIdByTitle } from '../agents/agentDirectory'
import { SNAKE_STREAM_ACTOR, appendWeMediaReviseLine } from '../candidates/streamLines'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { runPostRevise } from '../workflow/postGenerationRevise'
import { flowOfPayload } from '../workflow/postgenFlow'
import { appendVersioned } from '@platform/agent-hall/runtime/versionedAppend'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * 叫审那条群消息的重试间隔（2026-12-15 真机 `bot/unavailable`：宿主说「没确认落盘，用同一个 requestId
 * 重试」）。宿主按 requestId 幂等，所以重试不会在群里贴两遍。
 */
const WAKE_POST_RETRY_DELAYS_MS = Object.freeze([400, 1_200, 3_000])
const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

/**
 * 这个群**现在**到第几行了（宿主 state 里每条房间带 `seq`）。
 *
 * 为什么要它：续单只认「本次之后」的群消息。按 seq 增量读账本（`group-rows`）才既读得到
 * round 结束后的回复、又不会把上一轮的「结论：过」当成本次。
 */
async function roomSeqOf(client: HostRoomClient, roomId: string): Promise<number | undefined> {
  const state = await client.readState()
  if (!state.ok) return undefined
  const value = state.value as { rooms?: unknown } | null
  const rooms = Array.isArray(value?.rooms) ? value.rooms : []
  const hit = rooms.find((entry) => typeof entry === 'object' && entry !== null
    && (entry as Record<string, unknown>).id === roomId) as Record<string, unknown> | undefined
  const seq = Number(hit?.seq)
  return Number.isInteger(seq) && seq >= 0 ? seq : undefined
}

export function wirePostRevise(input: Readonly<{
  workLog: Pick<PostWorkLogStorePort, 'detail' | 'appendWorkLog'>
  log?: LogFn
  /** 把改版交给祖师爷（平台只叫醒它，由它自己调 publish_revision 发；不接就不交）。 */
  handoffRevision?: (payload: Readonly<{ version: number; title: string; body: string; workKey: string; roomName?: string }>) => Promise<void>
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
    const reviewerName = weMediaLeadRole.title
    const rooms = groupTaskRooms()
    if (rooms === undefined) return { ok: false, detail: '宿主房间客户端没接线，盯不了群' }
    /** 同一条叫审消息在重试之间复用同一个 requestId（宿主按它幂等）。 */
    const wakeKeys = new Map<string, string>()
    /**
     * 本次续单从哪一行开始看（runner 起来这一刻的群 seq）。
     * 拿不到就不按 seq 读——宁可回落旧路，也不把上一轮的结论当成本次。
     */
    const baseSeq = await roomSeqOf(rooms, roomId)
    if (baseSeq === undefined) input.log?.('warn', 'post-revise-base-seq-missing', { roomId })
    const outcome = await runPostRevise(
      {
        workKey, roomId, feedback, version: latest.revision, previousTitle, previousBody,
        flow: flowOfPayload(payload),
        ...(textOf(plan.writer) === '' ? {} : { writerName: textOf(plan.writer) }),
        ...(reviewerName === '' ? {} : { reviewerName })
      },
      {
        readRoom: async (id) => {
          /**
           * ① 先读**账本**（`group-rows`，按 seq 增量）：2026-12-15 真机就卡在这——
           * `room-progress` 只回还活着的 round，round 一结束审稿那两条就再也读不到，
           * runner 不报错、也不超时，只是永远等不到结论。
           */
          if (rooms.rowsSince !== undefined && baseSeq !== undefined) {
            const latest = await roomSeqOf(rooms, id)
            const view = await rooms.rowsSince({ roomId: id, from: baseSeq, ...(latest === undefined ? {} : { to: latest }) })
            if (view.ok) {
              const rows = view.value.rows
                .filter((row) => (row.kind ?? '') === '' && row.text.trim() !== '')
                .map((row) => ({ speaker: row.speaker, text: row.text, at: row.at }))
              input.log?.('info', 'post-revise-read', {
                source: 'rows', from: baseSeq, to: latest ?? null, rows: rows.length, active: view.value.active
              })
              return rows
            }
            input.log?.('warn', 'post-revise-rows-failed', { from: baseSeq, reason: view.reason })
          }
          // ② 回落旧路（round 还活着时它仍是最快的一手读数）。
          const progress = await rooms.progress(id)
          if (!progress.ok) {
            input.log?.('warn', 'post-revise-progress-failed', { reason: progress.reason })
            return null
          }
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
          input.log?.('info', 'post-revise-read', { source: 'progress', rows: rows.length })
          return rows
        },
        appendVersion: ({ version, title, body, review }) => {
          const at = new Date().toISOString()
          /**
           * payload 以**写这一刻**库里最新一版为底（2026-12-15 真机）：以前用 runner 启动时抓的那份
           * `payload` 快照重拼整份，中间别的写者记的键（`reviseChannel` 尤其）会被冲掉，改版就发不回去。
           * 这里只覆盖改版自己那三样：reader／revise／post.title·body。
           */
          const written = appendVersioned(input.workLog, {
            workKey,
            revision: version,
            actorKey: latest.actorKey,
            eventKind: latest.eventKind === 'ai-action' ? 'ai-action' : latest.eventKind,
      streamLine: false,
            status: 'succeeded',
            occurredAt: latest.occurredAt,
            recordedAt: at,
            titleKey: latest.titleKey,
            titleParams: latest.titleParams as never,
            detailRef: { ...latest.detailRef }
          } as never, (latestPayload) => {
            const base = latestPayload ?? payload
            const basePost = typeof base.post === 'object' && base.post !== null ? base.post as Record<string, unknown> : {}
            return {
              ...base,
              // 读者原话逐字进记录（零处理），版本号一并记下。
              reader: { message: feedback },
              revise: { version, readerFeedback: feedback, review, ofVersion: latest.revision },
              post: { ...basePost, title, body }
            }
          }, {
            fallbackRevision: version,
            ...(input.log === undefined ? {} : { log: (event: string, fields?: Record<string, unknown>) => input.log?.('warn', event, fields) })
          })
          if (written === undefined) {
            input.log?.('warn', 'post-revise-version-failed', { workKey, version })
          } else {
            appendWeMediaReviseLine({
              actorKey: postAgentIdByTitle(textOf(plan.writer)) ?? SNAKE_STREAM_ACTOR,
              title,
              resultKey: 'reviseNew'
            })
          }
        },
        ...(input.handoffRevision === undefined ? {} : {
          handoffRevision: async ({ version, title, body }) => {
            await input.handoffRevision?.({ version, title, body, workKey, ...(roomName === '' ? {} : { roomName }) })
          }
        }),
        // 平台主动叫醒审稿：写手改完只贴在群里、没 @ 审稿时也不至于停住（2026-12-15 真机）。
        // 失败按**同一个 requestId** 退避重试几次（2026-12-15 真机 bot/unavailable 一次失败就哑掉）。
        wakeReviewer: async ({ text }) => {
          const requestId = wakeKeys.get(text) ?? `revise-wake-post:${workKey}:${String(wakeKeys.size)}`
          wakeKeys.set(text, requestId)
          let lastReason = ''
          for (let attempt = 0; ; attempt += 1) {
            const posted = await rooms.postMessage({ sessionId: roomId, text, requestId })
            if (posted.ok) {
              input.log?.('info', 'post-revise-wake-post-sent', { requestId, attempts: attempt + 1 })
              return
            }
            lastReason = posted.reason
            if (attempt >= WAKE_POST_RETRY_DELAYS_MS.length) break
            await sleepMs(WAKE_POST_RETRY_DELAYS_MS[attempt] ?? 0)
          }
          input.log?.('warn', 'post-revise-wake-post-failed', { requestId, reason: lastReason })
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
