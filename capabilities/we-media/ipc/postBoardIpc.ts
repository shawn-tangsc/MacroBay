import type { ProductIpcHandler, ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { POST_BOARD_IPC_METHODS } from '../contracts/postBoardListIpcMethods'
import { currentPostBoardListReader, type PostBoardListReader } from '../contracts/postBoardListReader'

/**
 * 发帖两列（只读）IPC 处理逻辑（技术方案 §二·五 S1.1）：
 * - 读口没注入 → unavailable / post-board-list-unavailable；
 * - 读失败 → unavailable / post-board-list-unreadable（读不到 ≠ 没有发布记录）；
 * - 成功 → available + rows + counts（空数组只表示确实没有 writing / published 两态记录）。
 */
export function createPostBoardListIpcHandler(listPosts?: PostBoardListReader): ProductIpcHandler {
  return async () => {
    const read = listPosts ?? currentPostBoardListReader()
    if (read === undefined) return { state: 'unavailable', reasonCode: 'post-board-list-unavailable' }
    try {
      const data = read()
      return { state: 'available', rows: data.rows, counts: data.counts }
    } catch {
      return { state: 'unavailable', reasonCode: 'post-board-list-unreadable' }
    }
  }
}

export function registerPostBoardListIpc(
  productId: string,
  register: ProductIpcRegistrar,
  listPosts?: PostBoardListReader
): void {
  register(productId, POST_BOARD_IPC_METHODS.postBoardList, createPostBoardListIpcHandler(listPosts))
}
