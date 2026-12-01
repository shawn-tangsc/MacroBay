import { AsyncLocalStorage } from 'node:async_hooks'

import type { NotificationDiagnosticsSink } from '../contracts/notificationContracts'

/**
 * 变更队列的**看守**（2026-12-01 事故：队列堵住后 66 次提交一声不响，账本记了、通知中心 0 条、日志 0 行）。
 *
 * 排队本身是对的——整份 `notifications.json` 的「读—改—写」必须整段串行化，否则后写的那次
 * 带着旧底稿整份覆盖，前一条记录照样被抹掉。缺的是**上限**：`then(op, op)` 只把 rejection
 * 转成下一次执行，挡不住某一次永不 settle，后面每一条都在陪葬，且不留一个字。
 *
 * 三条口径：
 * 1. **单次操作有上限**。`stuckAfterMs` 到点就判这一次失败，调用方当场拿到
 *    `NotificationMutationQueueTimeoutError`，队列**继续往下跑**，后来者不陪葬。
 *    数值取 120 秒：一次提交的活是「读盘 + 规划 + 写盘 + 投递」，正常几百毫秒；
 *    投递端口自己有超时，卡住的是文件 IO 或设置读取，两分钟足够分辨「慢」与「不回来了」。
 *    再短会把慢盘上的正常提交判死，再长则读者点「已读」要干等更久。
 * 2. **被放弃的那次不许再写盘**。超时只是不再等它，它自己稍后仍可能恢复执行——
 *    带着旧底稿整份重写，就会把新写进去的记录抹掉（那正是队列要防的 bug 换了个入口）。
 *    所以每次操作带一个世代号，超时即换代，旧世代的写盘一律丢弃并留痕（`abandoned-write-dropped`）。
 * 3. **卡住要留痕**。一条具名诊断（`mutation-queue-stuck`：操作名 + 阶段 + 耗时），
 *    落盘由装配层负责；不写正文、不写载荷。
 */
export const DEFAULT_MUTATION_STUCK_AFTER_MS = 120_000

export class NotificationMutationQueueTimeoutError extends Error {
  constructor(
    readonly operation: string,
    readonly elapsedMs: number
  ) {
    super(`notification mutation "${operation}" did not settle within ${elapsedMs}ms and was abandoned`)
    this.name = 'NotificationMutationQueueTimeoutError'
  }
}

export type ScheduledTimeout = { cancel: () => void }

export type NotificationMutationQueue = {
  /** 排进唯一的那条链。`operationName` 只进诊断，不改任何语义。 */
  run: <T>(operation: () => Promise<T>, operationName?: string) => Promise<T>
  /** 当前世代：被放弃的那一代之后 +1。写盘侧据此判断自己是不是已经过期的幽灵。 */
  epoch: () => number
}

type MutationContext = { epoch: number }

const context = new AsyncLocalStorage<MutationContext>()

/**
 * 当前正在执行的操作所属世代（不在队列里时是 `undefined`）。
 * 写盘处用它判断「我这次操作是不是已经被判死」——幽灵操作恢复后必须闭上嘴。
 */
export function currentMutationEpoch(): number | undefined {
  return context.getStore()?.epoch
}

function defaultSchedule(callback: () => void, ms: number): ScheduledTimeout {
  const timer = setTimeout(callback, ms)
  // 看守不该拖住进程退出：它只负责记录与放行，不是工作本身。
  ;(timer as unknown as { unref?: () => void }).unref?.()
  return { cancel: () => clearTimeout(timer) }
}

export function createNotificationMutationQueue(input: {
  diagnostics: NotificationDiagnosticsSink
  nowMs: () => number
  nowIso: () => string
  stuckAfterMs?: number
  scheduleTimeout?: (callback: () => void, ms: number) => ScheduledTimeout
  /** 判死一次操作之后调用：运行时据此丢掉内存缓存，下一次读必须重新读盘。 */
  onAbandon?: () => void
}): NotificationMutationQueue {
  const stuckAfterMs = input.stuckAfterMs ?? DEFAULT_MUTATION_STUCK_AFTER_MS
  const schedule = input.scheduleTimeout ?? defaultSchedule

  let tail: Promise<unknown> = Promise.resolve()
  let epoch = 0

  /** 诊断出口自己抛错时不许把队列拖下水：看守是观察者，不是参与者。 */
  function report(entry: Parameters<NotificationDiagnosticsSink>[0]): void {
    try {
      input.diagnostics(entry)
    } catch {
      // 忽略：留痕失败不能变成提交失败。
    }
  }

  function abandon(operation: string, startedAt: number, ticket: { abandoned: boolean }): void {
    ticket.abandoned = true
    epoch += 1
    const elapsedMs = input.nowMs() - startedAt
    report({
      code: 'mutation-queue-stuck',
      level: 'error',
      reason: 'operation-timeout',
      operation,
      elapsedMs,
      at: input.nowIso()
    })
    try {
      input.onAbandon?.()
    } catch {
      // 缓存清不掉也不阻断：下一次读仍会走 load()。
    }
  }

  function execute<T>(
    ticket: { abandoned: boolean },
    operation: () => Promise<T>,
    operationName: string
  ): Promise<T> {
    const startedAt = input.nowMs()
    const run = context.run({ epoch }, operation)
    let failDeadline: ((error: Error) => void) | null = null
    // 判死只 reject 这个 deadline——`run` 那个 Promise 可能永不返回，绝不能让队列去等它。
    const deadline = new Promise<T>((_resolve, reject) => {
      failDeadline = reject
    })
    const timeout = schedule(() => {
      if (ticket.abandoned) return
      abandon(operationName, startedAt, ticket)
      failDeadline?.(new NotificationMutationQueueTimeoutError(operationName, input.nowMs() - startedAt))
    }, stuckAfterMs)
    return Promise.race([run, deadline]).finally(() => timeout.cancel())
  }

  function run<T>(operation: () => Promise<T>, operationName = 'mutation'): Promise<T> {
    const ticket = { abandoned: false }
    const turn = tail.then(
      () => execute(ticket, operation, operationName),
      () => execute(ticket, operation, operationName)
    )
    // 交棒只等「这次的结果或判死」，不等那个可能永不返回的底层 Promise。
    tail = turn.then(
      () => undefined,
      () => undefined
    )
    return turn
  }

  return { run, epoch: () => epoch }
}
