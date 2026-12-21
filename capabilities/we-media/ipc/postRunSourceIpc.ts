import type { ProductIpcHandler, ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { currentPostRunSourceReader, type PostRunSourceReader } from '../contracts/postRunSourceReader'
import { POST_RUN_SOURCE_IPC_METHODS } from '../contracts/postRunSourceIpcMethods'

/**
 * 发帖记录（只读）IPC 的**处理逻辑**（2026-12-20 从产品 `registerPostRunSourceIpc` 迁入）。
 *
 * 产品只负责把 productId 与方法名绑上（那是产品装配自己的事）；这个文件只管：
 * - 请求无 `requestKey` → `rejected` / `request-invalid`；
 * - 读口没注入 → `unavailable` / `post-run-source-unavailable`；
 * - 读失败 → `unavailable` / `post-run-source-unreadable`（读不到不等于没有这一单）。
 */
export function createPostRunSourceIpcHandler(postRunSource?: PostRunSourceReader): ProductIpcHandler {
  return async (payload) => {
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
  }
}

/**
 * 产品装配只把 productId 与方法名绑上（产品身份由调用方传入，能力包不认识产品名）。
 */
export function registerPostRunSourceIpc(
  productId: string,
  register: ProductIpcRegistrar,
  postRunSource?: PostRunSourceReader
): void {
  register(productId, POST_RUN_SOURCE_IPC_METHODS.postRunSource, createPostRunSourceIpcHandler(postRunSource))
}
