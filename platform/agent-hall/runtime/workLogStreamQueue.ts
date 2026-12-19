/**
 * 事务内写的记录：等提交后确认行还在，再往 zsh 内存流水补一行（回滚不写假行）。
 * 抽出来是为了让 workLogStore 本体不超过文件体积门禁。
 */
import type { DatabaseSync } from 'node:sqlite'

import { appendWorkLogStreamLine, type HallStreamLineInput } from './workLogStreamLine'

export type WorkLogStreamQueue = Readonly<{
  queue: (seq: number, input: HallStreamLineInput) => void
}>

export function createWorkLogStreamQueue(database: DatabaseSync, table: string): WorkLogStreamQueue {
  const pending: Array<Readonly<{ seq: number; input: HallStreamLineInput }>> = []
  let flushScheduled = false

  const flush = (): void => {
    flushScheduled = false
    const batch = pending.splice(0)
    try {
      // 数据库可能在微任务之前就被关了（用例收尾/关库）：那一刻没有记录可对，静默收手。
      if (database.isTransaction) return
      for (const entry of batch) {
        const present = database.prepare(`select 1 as present from ${table} where seq = ?`).get(entry.seq) !== undefined
        if (present) appendWorkLogStreamLine(entry.input)
      }
    } catch {
      /* 流水写失败不影响已提交的记录 */
    }
  }

  return Object.freeze({
    queue: (seq, input) => {
      if (!database.isTransaction) {
        appendWorkLogStreamLine(input)
        return
      }
      pending.push({ seq, input })
      if (flushScheduled) return
      flushScheduled = true
      queueMicrotask(flush)
    }
  })
}
