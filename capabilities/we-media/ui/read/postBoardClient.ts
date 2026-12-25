import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type { PostBoardListCounts, PostBoardListResult, PostBoardListRow } from '../../contracts/postBoardList'
import { POST_BOARD_IPC_METHODS } from '../../contracts/postBoardListIpcMethods'

function countsOf(value: unknown): PostBoardListCounts | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const drafting = record.drafting
  const ready = record.ready
  const published = record.published
  if (typeof drafting !== 'number' || typeof ready !== 'number' || typeof published !== 'number') return undefined
  return { drafting, ready, published }
}

/**
 * 发帖两列（只读）渲染层客户端（技术方案 §二·五 S1.1）：`list() → PostBoardListResult`。
 *
 * 读不到（IPC unavailable 或调用抛错）返回 unavailable + 原因码，**不**伪装成空数组；
 * 空数组只表示读到了、确实没有 writing / published 记录。
 */
export function createPostBoardListClient(): Readonly<{
  list: () => Promise<PostBoardListResult>
}> {
  return Object.freeze({
    async list(): Promise<PostBoardListResult> {
      let raw: unknown
      try {
        raw = await invokeRegisteredMethod(POST_BOARD_IPC_METHODS.postBoardList, {})
      } catch {
        return { state: 'unavailable', reasonCode: 'post-board-list-unreadable' }
      }
      const envelope = raw as Record<string, unknown> | null
      const counts = envelope === null || typeof envelope !== 'object' ? undefined : countsOf(envelope.counts)
      if (envelope !== null && typeof envelope === 'object' && envelope.state === 'available'
        && Array.isArray(envelope.rows) && counts !== undefined) {
        return {
          state: 'available',
          rows: envelope.rows as readonly PostBoardListRow[],
          counts
        }
      }
      const reasonCode = envelope !== null && typeof envelope === 'object' && typeof envelope.reasonCode === 'string'
        ? envelope.reasonCode
        : 'post-board-list-unavailable'
      return { state: 'unavailable', reasonCode }
    }
  })
}

export type PostBoardListClient = ReturnType<typeof createPostBoardListClient>
