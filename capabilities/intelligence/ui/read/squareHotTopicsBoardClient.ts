import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'
import type { SquareHotTopicsBoardView } from '../../contracts/squareHotTopicsBoard'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

function isBoardView(value: unknown): value is SquareHotTopicsBoardView {
  if (typeof value !== 'object' || value === null) return false
  const view = value as Record<string, unknown>
  if (view.state === 'not-captured') return true
  return (view.state === 'ok' || view.state === 'expired')
    && typeof view.capturedAt === 'string'
    && typeof view.sourcePage === 'string'
    && Array.isArray(view.rows)
}

/**
 * 热点当前榜只读客户端（申猴·情报黑市用）。
 *
 * 只做一件事：走新通道取当前榜。抛错/桥断原样抛给调用方落「读失败」；
 * `not-captured` 是**确实没有**，不在这里吞成空数组，也不把失败改成 not-captured。
 */
export type SquareHotTopicsBoardClient = Readonly<{
  getBoard: () => Promise<SquareHotTopicsBoardView>
}>

export function createSquareHotTopicsBoardClient(invoke: Invoke = invokeRegisteredMethod): SquareHotTopicsBoardClient {
  return {
    getBoard: async () => {
      const result = await invoke(INTELLIGENCE_IPC_CHANNELS.getSquareHotTopicsBoard)
      if (!isBoardView(result)) throw new Error('Square hot topics board response is malformed.')
      return result
    }
  }
}

export const squareHotTopicsBoardClient = createSquareHotTopicsBoardClient()
