/**
 * 「写下一版」的唯一兜底算法（2026-12-15 真机：记录卡在 revision 13，之后每次写都
 * `UNIQUE constraint failed: mi_work_log.work_key, mi_work_log.revision`）。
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
  const detail = workLog.detail
  let revision = options.fallbackRevision ?? entry.revision
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const next = detail === undefined ? revision : nextRevisionOf({ detail }, entry.workKey, revision)
    try {
      workLog.appendWorkLog({ ...entry, revision: next })
      return next
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 只有「同一版本已存在」值得重读重试；别的错重试也没用。
      if (!message.includes('UNIQUE constraint failed')) {
        options.log?.('work-log-append-failed', { workKey: entry.workKey, revision: next, message })
        return undefined
      }
      options.log?.('work-log-revision-collided', { workKey: entry.workKey, revision: next, attempt })
      revision = next + 1
    }
  }
  return undefined
}
