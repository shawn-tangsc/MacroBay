import type { PostRunSource } from '@capabilities/we-media/ui'

import { POST_RUN_SOURCE_IPC_METHODS, POST_RUN_SOURCE_PRODUCT_ID } from '../../../contracts/postRunSourceIpcMethods'
import type { ProductsInvoke } from './productsInvoke'

/**
 * 发帖记录（只读）客户端：`requestKey → PostRunSource | null`。
 *
 * 读失败抛错（调用方说「读不到」）；`null` 只表示帖子库里没有这一单。
 * 能力包只接 `setPostDetailClient` 注入的 `postRunSource` 端口，不 import 产品 IPC。
 */
function defaultInvoke(): ProductsInvoke {
  return async (productId, method, payload) => {
    const products = typeof window === 'undefined' ? undefined : window.platform?.products
    return products!.invoke(productId, method, payload)
  }
}

export function createPostRunSourceClient(
  invoke: ProductsInvoke = defaultInvoke()
): Readonly<{ postRunSource: (requestKey: string) => Promise<PostRunSource | null> }> {
  return Object.freeze({
    async postRunSource(requestKey: string): Promise<PostRunSource | null> {
      const envelope = await invoke(POST_RUN_SOURCE_PRODUCT_ID, POST_RUN_SOURCE_IPC_METHODS.postRunSource, { requestKey })
      const raw = envelope as Record<string, unknown> | null
      if (raw === null || typeof raw !== 'object' || raw.state !== 'available') {
        throw new Error(`post-run-source-unavailable:${String(raw?.reasonCode ?? 'unknown')}`)
      }
      return (raw.source ?? null) as PostRunSource | null
    }
  })
}
