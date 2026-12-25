import type { ProductIpcHandler, ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { POST_BOARD_IPC_METHODS } from '../contracts/postBoardListIpcMethods'
import { currentPostSendHandler, type SendPostResult } from '../contracts/postSend'

export function createSendPostIpcHandler(): ProductIpcHandler {
  return async (payload) => {
    const postId = payload !== null && typeof payload === 'object' && typeof (payload as { postId?: unknown }).postId === 'string'
      ? (payload as { postId: string }).postId.trim()
      : ''
    if (postId === '') return { ok: false, code: 'not-found' } satisfies SendPostResult
    const handler = currentPostSendHandler()
    if (handler === undefined) return { ok: false, code: 'not-wired' } satisfies SendPostResult
    try {
      return await handler({ postId })
    } catch {
      return { ok: false, code: 'failed' } satisfies SendPostResult
    }
  }
}

export function registerPostSendIpc(productId: string, register: ProductIpcRegistrar): void {
  register(productId, POST_BOARD_IPC_METHODS.sendPostToChannels, createSendPostIpcHandler())
}
