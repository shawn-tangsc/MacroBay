import {
  expireDueNotifications,
  normalizeNotificationStoreState,
  reactivateSnoozedNotifications,
  type NotificationStoreState
} from '../store/notificationStore'
import type { NotificationDiagnosticsSink } from '../contracts/notificationContracts'
import type { NotificationStorage } from './notificationJsonStorage'

/**
 * 通知状态的内存缓存与写盘（从 `notificationRuntime.ts` 抽出，运行时越过体积线之后）。
 *
 * 两件事各自有理由：
 * - **缓存**：整份 JSON 的读—改—写靠它只读一次盘；判死一次操作时必须**丢掉它**
 *   （`invalidate`），否则下一次操作拿着过期底稿再写一遍。
 * - **写盘栅栏**：被判死的那次操作恢复后仍会走到 `persist`，带走的是旧底稿；
 *   放它写就把后来者写进的记录整份抹掉。世代对不上就丢弃并留痕，不静默。
 */
export function createNotificationStoreCache(input: {
  storage: NotificationStorage
  diagnostics: NotificationDiagnosticsSink
  nowIso: () => string
  /** 队列当前世代。 */
  epoch: () => number
  /** 正在执行的这次操作所属世代；不在队列里时为 `undefined`（不设栅栏）。 */
  writingEpoch: () => number | undefined
}) {
  let cache: NotificationStoreState | null = null

  async function load(): Promise<NotificationStoreState> {
    if (cache) return cache
    const state = normalizeNotificationStoreState(await input.storage.read())
    const now = input.nowIso()
    const normalized = {
      ...state,
      records: expireDueNotifications(reactivateSnoozedNotifications(state.records, now), now),
      // 计数桶的回收只由清理任务与下一次写入负责；读取时静默丢弃会让「清理释放了几条」永远报 0。
      dailyCounters: state.dailyCounters ?? {}
    }
    cache = normalized
    return normalized
  }

  async function persist(state: NotificationStoreState): Promise<void> {
    const writingEpoch = input.writingEpoch()
    if (writingEpoch !== undefined && writingEpoch !== input.epoch()) {
      input.diagnostics({
        code: 'mutation-queue-stuck',
        level: 'warn',
        reason: 'abandoned-write-dropped',
        at: input.nowIso()
      })
      return
    }
    cache = state
    await input.storage.write(state)
  }

  return {
    load,
    persist,
    /** 丢掉内存缓存：下一次 `load()` 必须重新读盘。 */
    invalidate: (): void => {
      cache = null
    }
  }
}
