import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { POST_BOARD_IPC_METHODS } from '../../contracts/postBoardListIpcMethods'
import type { SendPostResult } from '../../contracts/postSend'

/** §9.34 列表行尾「发送」的渲染层客户端：只调同一条产品 IPC，不叫醒 AI、不新建群。 */
export function createPostSendClient(): Readonly<{ send: (postId: string) => Promise<SendPostResult> }> {
  return Object.freeze({
    async send(postId: string): Promise<SendPostResult> {
      try {
        const raw = await invokeRegisteredMethod(POST_BOARD_IPC_METHODS.sendPostToChannels, { postId })
        if (raw !== null && typeof raw === 'object' && typeof (raw as { ok?: unknown }).ok === 'boolean') {
          return raw as SendPostResult
        }
        return { ok: false, code: 'failed', state: 'ready', status: 'failed' }
      } catch {
        return { ok: false, code: 'not-wired' }
      }
    }
  })
}
