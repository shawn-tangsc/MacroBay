/**
 * 重启丢单的收口（2026-12-14 真机：应用重启后运行时的「在跑表」只在内存里，正在跑的单全丢，
 * `submit_delivery` 一律回「现在没有在跑的单」，bot 在群里跑五分钟才发现没单）。
 *
 * 这里只做一件事：**启动时把上一进程没跑完的 postgen 单明白地标成失败**，说清「应用重启，单没走完」，
 * 不留一片「进行中」的假象，也不静默消失。
 *
 * 两条边界：
 * ```
 * ① 只动 postgen: 且最新一版仍是 running 的单；别的线（askbot:、selftest: 旧行）一行不碰；
 * ② 不清掉稿子：payload 全部继承，只多一个 `restartInterrupted` 标记——那单写好的几棒还在，
 *    之后 still 可以用 report_finished 带群名让兜底按群里已交的几棒收口（见 finishStateOf）。
 * ```
 */
import { postWorkLogActorOf } from '../contracts/actorDeclaration'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'

import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '@platform/agent-hall'
import { groupNameOfPostId } from '../contracts/postGroupName'
import { roomIdOfRecord, tokenPatchOf, tokenStepsOf } from '../contracts/postTokenFields'

/** 启动清扫写下的那句结论（读者在殿里看到的就是它）。 */
export const RESTART_INTERRUPTED_DETAIL = '应用重启，单没走完（带群名上报可按群里已交的几棒收口）'

const SNAKE_ACTOR_KEY = 'zodiac-snake'

type SweepWorkLog = Pick<PostWorkLogStorePort, 'list'> & Partial<Pick<PostWorkLogStorePort, 'detail' | 'appendWorkLog'>>

export type RestartSweepResult = Readonly<{ closed: readonly string[]; failed: readonly string[] }>

/**
 * 把上一进程遗留的 running postgen 单收口成失败。
 *
 * 判据只看记录：`list()` 折叠后每个 workKey 一行的**最新状态**是 running、前缀是 `postgen:`。
 * 有 detail/appendWorkLog 才写新版本；写不了就只报出这些单（调用方记日志），绝不假装收口。
 */
export function closeRestartOrphanedPostOrders(
  input: Readonly<{
    workLog: SweepWorkLog
    now: () => number
    log?: (event: string, fields?: Record<string, unknown>) => void
    limit?: number
  }>
): RestartSweepResult {
  const { workLog } = input
  let page: ReturnType<PostWorkLogStorePort['list']>
  try {
    page = workLog.list({ limit: input.limit ?? 100 })
  } catch {
    return { closed: [], failed: [] }
  }
  const at = new Date(input.now()).toISOString()
  const closed: string[] = []
  const failed: string[] = []
  const titleKey = postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction'))
    ?? postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]
  for (const item of page.items) {
    if (item.status !== 'running' || !item.workKey.startsWith('postgen:')) continue
    const detail = workLog.detail
    const append = workLog.appendWorkLog
    if (detail === undefined || append === undefined || titleKey === undefined) { failed.push(item.workKey); continue }
    let latest: { revision: number; payload?: Readonly<Record<string, unknown>> } | undefined
    try {
      latest = detail(item.workKey).items.at(-1) as typeof latest
    } catch {
      failed.push(item.workKey)
      continue
    }
    if (latest === undefined) { failed.push(item.workKey); continue }
    const basePayload = (latest.payload ?? {}) as Record<string, unknown>
    const roomName = roomNameOfPayload(basePayload) ?? roomNameOfWorkKey(item.workKey)
    const object = typeof basePayload.news === 'object' && basePayload.news !== null
      ? String((basePayload.news as Record<string, unknown>).title ?? '')
      : ''
    try {
      append({
        workKey: item.workKey,
        revision: latest.revision + 1,
        actorKey: SNAKE_ACTOR_KEY,
        eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
        status: unifiedWriteStatusOf('failed'),
        occurredAt: at,
        recordedAt: at,
        titleKey,
        titleParams: { object: object === '' ? item.workKey : object },
        detailRef: { groupName: roomName, restartInterrupted: true },
        payload: {
          ...basePayload,
          ...tokenPatchOf(basePayload, roomIdOfRecord({
            detailRef: (latest as { detailRef?: Record<string, unknown> }).detailRef,
            ...basePayload
          }), tokenStepsOf(basePayload) ?? tokenStepsOf(latest)),
          restartInterrupted: { at },
          detail: RESTART_INTERRUPTED_DETAIL
        }
      })
      closed.push(item.workKey)
      input.log?.('post-generation-restart-orphan-closed', { order: item.workKey, room: roomName })
    } catch (error) {
      failed.push(item.workKey)
      input.log?.('post-generation-restart-orphan-close-failed', {
        order: item.workKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return { closed, failed }
}

const roomNameOfPayload = (payload: Readonly<Record<string, unknown>>): string | undefined => {
  const room = payload.roomName
  return typeof room === 'string' && room.trim() !== '' ? room.trim() : undefined
}

/** workKey 形如 `postgen:<群名>@<ISO>`：群名就是冒号之后、@ 之前那一段（与读口同一单点解析）。 */
const roomNameOfWorkKey = (workKey: string): string => {
  const parsed = groupNameOfPostId(workKey)
  if (parsed !== undefined) return parsed
  const afterPrefix = workKey.startsWith('postgen:') ? workKey.slice('postgen:'.length) : workKey
  const at = afterPrefix.lastIndexOf('@')
  return at > 0 ? afterPrefix.slice(0, at) : afterPrefix
}
