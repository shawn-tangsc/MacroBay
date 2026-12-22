/**
 * 「写下一版」的机制（设计 §9.6.1，从产品的 `askbot/workLogAppendNext.ts` 搬来）。
 *
 * 两次真机事故的修复就在这里，谁都不该重写一遍：
 *  1. 三路各自算版本撞车（记录卡在 revision 13）→ 版本以库为准 + `UNIQUE` 冲突重读重试；
 *  2. 内存快照把别人刚写的键冲掉（改版记了频道，被仍在跑的工作流用旧快照整份覆盖）
 *     → payload 以**写这一刻库里最新一版**为底合并。
 *
 * 这一层只认「一个能读 detail、能追加一行的存储」，不认识产品、不认识表；入参仍是旧信封
 * （`event_kind`/`status`），2b-3 写点换到新 API 后这条兼容路径会自然退休。
 */
import type { WorkLogEntryInput } from '../contracts/workLog'

export type LatestPayload = Readonly<Record<string, unknown>> | undefined

/** 新版 payload 怎么算：入参是写这一刻库里最新一版的 payload。 */
export type PayloadMerge = (latest: LatestPayload) => Readonly<Record<string, unknown>> | undefined

export type VersionedStorePort = Readonly<{
  /** 读这条链（缺省＝只能按调用方给的起点写，仍会走冲突重试）。 */
  detail?: (workKey: string) => Readonly<{ items: readonly Readonly<{ revision: number; payload?: Readonly<Record<string, unknown>> }>[] }>
  appendWorkLog: (entry: WorkLogEntryInput) => unknown
}>

export type VersionedAppendOptions = Readonly<{
  fallbackRevision?: number
  log?: (event: string, fields?: Readonly<Record<string, unknown>>) => void
  throwOnFailure?: boolean
}>

/** 该 workKey 最新一版（读不到或读失败都返回 undefined——调用方照空对象写，不抛）。 */
function latestOf(store: VersionedStorePort, workKey: string): { revision: number; payload?: Readonly<Record<string, unknown>> } | undefined {
  if (store.detail === undefined) return undefined
  try {
    return store.detail(workKey).items.at(-1)
  } catch {
    return undefined
  }
}

export function nextRevisionOfFrom(store: Pick<VersionedStorePort, 'detail'>, workKey: string, fallback: number): number {
  const latest = latestOf(store as VersionedStorePort, workKey)
  return latest === undefined ? fallback : Math.max(latest.revision + 1, 1)
}

/**
 * 写下一版：版本以库为准、冲突重读重试（最多 3 次）；`merge` 给 undefined 就整份覆盖。
 * 返回真的写进去的那一版号；写不进去返回 undefined（由调用方留痕）。
 */
export function appendVersioned(
  store: VersionedStorePort,
  entry: WorkLogEntryInput,
  merge: PayloadMerge,
  options: VersionedAppendOptions = {}
): number | undefined {
  let revision = options.fallbackRevision ?? entry.revision
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const latest = latestOf(store, entry.workKey)
    const next = latest === undefined ? Math.max(revision, 1) : Math.max(latest.revision + 1, 1)
    const payload = merge(latest?.payload) ?? entry.payload
    try {
      store.appendWorkLog({ ...entry, revision: next, ...(payload === undefined ? {} : { payload }) })
      return next
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE constraint failed')) {
        options.log?.('agent-hall.record-write-failed', { workKey: entry.workKey, revision: next, message })
        if (options.throwOnFailure === true) throw error
        return undefined
      }
      options.log?.('agent-hall.record-revision-collided', { workKey: entry.workKey, revision: next, attempt })
      revision = next + 1
    }
  }
  return undefined
}
