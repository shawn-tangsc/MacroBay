import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { currentPostRunSourceReader, type PostRunSourceReader } from '@capabilities/we-media'

import { POST_RUN_SOURCE_IPC_METHODS, POST_RUN_SOURCE_PRODUCT_ID } from '../../../contracts/postRunSourceIpcMethods'

/**
 * 发帖记录（只读）IPC：属发帖能力（we-media）的业务读口。
 *
 * 方法无条件注册（基线里有它，少一条就是 method-baseline-mismatch）；
 * 端口没注入回 unavailable，`source: null` 才是「帖子库里没有这一单」。
 */
export const POST_RUN_SOURCE_POST_METHOD = POST_RUN_SOURCE_IPC_METHODS.postRunSource

export function registerPostRunSourceIpc(
  register: ProductIpcRegistrar,
  /** 发帖记录读口（只读）：不注入就回 unavailable，抽屉说「读不到」，不画成「没有」。 */
  postRunSource?: PostRunSourceReader
): void {
  register(POST_RUN_SOURCE_PRODUCT_ID, POST_RUN_SOURCE_POST_METHOD, async (payload) => {
    const requestKey = typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>).requestKey
      : undefined
    if (typeof requestKey !== 'string' || requestKey.trim() === '') return { state: 'rejected', reasonCode: 'request-invalid' }
    const readSource = postRunSource ?? currentPostRunSourceReader()
    if (readSource === undefined) return { state: 'unavailable', reasonCode: 'post-run-source-unavailable' }
    try {
      return { state: 'available', source: readSource(requestKey) }
    } catch {
      return { state: 'unavailable', reasonCode: 'post-run-source-unreadable' }
    }
  })
}
