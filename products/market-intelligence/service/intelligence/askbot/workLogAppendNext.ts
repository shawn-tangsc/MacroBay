/**
 * 「写下一版」的唯一兜底算法（2026-12-15 真机：记录卡在 revision 13，之后每次写都
 * `UNIQUE constraint failed: agent_hall_work_log.work_key, agent_hall_work_log.revision`）。
 *
 * 根因：同一个 workKey 有**三路各自算版本号**——运行时的 `recordedVersions`、工作流的 `lastRevision`、
 * 监看回写用的「折叠行 revision + 1」。三路互相不知道对方刚写过，同一 revision 被两路使用就撞车；
 * 撞车后其中一路的记录静默丢掉（只留一行 warn），详情就停在旧版本。
 *
 * 这里改为**以库为准**：每次都取该 workKey 最新一版 +1；撞车就重读一次再试（最多 3 次）。
 * 版本号本来就是「这条链上的第几版」，库里的现值才是事实，内存计数器只该是快路径。
 */
import type { WorkLogEntryInput } from '../../../contracts/workLog'
import type { WorkLogStore } from '../store/workLogStore'

type AppendLike = Pick<WorkLogStore, 'appendWorkLog'> & Partial<Pick<WorkLogStore, 'detail'>>

/** 库里最新一版的 payload（读不到就是 undefined：调用方按空对象处理，不猜）。 */
export type LatestPayload = Readonly<Record<string, unknown>> | undefined

/**
 * 新版 payload 怎么算：**入参是写这一刻库里最新一版的 payload**，返回这一版要写的整份 payload。
 * 只覆盖自己那几个键，别人写的键（`reviseChannel`／`revise`／`reader`／`delivery` 等）原样保留。
 */
export type PayloadMerge = (latest: LatestPayload) => Readonly<Record<string, unknown>> | undefined

type AppendOptions = Readonly<{
  fallbackRevision?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
  /** 写不进去就把原始错误抛回去（兜底收口那一支要原话，不许把它变成一句泛泛的失败）。 */
  throwOnFailure?: boolean
}>

export function nextRevisionOf(workLog: Pick<WorkLogStore, 'detail'>, workKey: string, fallback: number): number {
  try {
    const latest = workLog.detail(workKey).items.at(-1)
    return latest === undefined ? fallback : Math.max(latest.revision + 1, 1)
  } catch {
    return fallback
  }
}

/**
 * 写一版：版本号以库为准、冲突重试。返回真的写进去的那一版号；写不进去返回 undefined（由调用方留痕）。
 * `entry.revision` 只作**首次尝试的起点**（拿不到 detail 时用它），不再当作权威。
 */
export function appendNextVersion(
  workLog: AppendLike,
  entry: WorkLogEntryInput,
  options: Readonly<{ fallbackRevision?: number; log?: (event: string, fields?: Record<string, unknown>) => void }> = {}
): number | undefined {
  return appendMergedVersion(workLog, entry, () => entry.payload, options)
}

/**
 * 写下一版，且**payload 以写这一刻库里最新一版为底合并**（2026-12-15 真机：改版记了频道，
 * 0.8 秒后被仍在跑的生成工作流用自己内存里的 run 快照重拼整份 payload 冲掉，改版发不回去）。
 *
 * 与 `appendNextVersion` 是同一条路，只多两件事：
 * 1. 每次尝试都重读最新一版，把它的 payload 交给 `merge`——重试时拿到的已经含对方刚写的键；
 * 2. 版本号仍取「最新 +1」，撞车重读重试。
 */
export function appendMergedVersion(
  workLog: AppendLike,
  entry: WorkLogEntryInput,
  merge: PayloadMerge,
  options: AppendOptions = {}
): number | undefined {
  const detail = workLog.detail
  let revision = options.fallbackRevision ?? entry.revision
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const latest = latestPayloadOf(detail, entry.workKey)
    const next = latest === undefined ? revision : Math.max(latest.revision + 1, 1)
    const payload = merge(latest?.payload) ?? entry.payload
    try {
      workLog.appendWorkLog({ ...entry, revision: next, payload } as WorkLogEntryInput)
      return next
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 只有「同一版本已存在」值得重读重试；别的错重试也没用。
      if (!message.includes('UNIQUE constraint failed')) {
        options.log?.('work-log-append-failed', { workKey: entry.workKey, revision: next, message })
        if (options.throwOnFailure === true) throw error
        return undefined
      }
      options.log?.('work-log-revision-collided', { workKey: entry.workKey, revision: next, attempt })
      revision = next + 1
    }
  }
  return undefined
}

/** 该 workKey 最新一版（读不到或读失败都返回 undefined——调用方照空对象写，不抛）。 */
function latestPayloadOf(
  detail: AppendLike['detail'],
  workKey: string
): Readonly<{ revision: number; payload?: Readonly<Record<string, unknown>> }> | undefined {
  if (detail === undefined) return undefined
  try {
    return detail(workKey).items.at(-1)
  } catch {
    return undefined
  }
}
