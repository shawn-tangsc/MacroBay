import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type { PostRunSource } from '../../contracts/postRunSource'
import { POST_RUN_SOURCE_IPC_METHODS } from '../../contracts/postRunSourceIpcMethods'

/**
 * 发帖记录（只读）渲染层客户端：`requestKey → PostRunSource | null`。
 *
 * 走平台 `invokeRegisteredMethod`（按方法名查生成路由，能力包不写产品 id）；方法名契约在
 * `contracts/postRunSourceIpcMethods.ts`。读失败抛错（调用方说「读不到」）；`null` 只表示
 * 帖子库里没有这一单。
 */
export function createPostRunSourceClient(): Readonly<{
  postRunSource: (requestKey: string) => Promise<PostRunSource | null>
}> {
  return Object.freeze({
    async postRunSource(requestKey: string): Promise<PostRunSource | null> {
      const envelope = await invokeRegisteredMethod(POST_RUN_SOURCE_IPC_METHODS.postRunSource, { requestKey })
      const raw = envelope as Record<string, unknown> | null
      if (raw === null || typeof raw !== 'object' || raw.state !== 'available') {
        throw new Error(`post-run-source-unavailable:${String(raw?.reasonCode ?? 'unknown')}`)
      }
      return (raw.source ?? null) as PostRunSource | null
    }
  })
}

export type PostRunSourceClient = ReturnType<typeof createPostRunSourceClient>
