import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
import type {
  XBloggerAccountResolveResult,
  XBloggerWhitelistAccount,
  XBloggerWhitelistView
} from '../contracts/xBloggerWhitelist'

/** 情报黑市设置面 · X 博主白名单（r58）的能力自有客户端。 */
export type XBloggerWhitelistClient = Readonly<{
  getWhitelist: () => Promise<XBloggerWhitelistView>
  resolveAccount: (handle: string) => Promise<XBloggerAccountResolveResult>
  saveWhitelist: (accounts: readonly XBloggerWhitelistAccount[]) => Promise<XBloggerWhitelistView>
}>

export function createXBloggerWhitelistClient(): XBloggerWhitelistClient {
  return {
    async getWhitelist() {
      return await invokeRegisteredMethod(INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist) as XBloggerWhitelistView
    },
    async resolveAccount(handle) {
      return await invokeRegisteredMethod(INTELLIGENCE_IPC_CHANNELS.resolveXBloggerAccount, { handle }) as XBloggerAccountResolveResult
    },
    async saveWhitelist(accounts) {
      return await invokeRegisteredMethod(INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist, { accounts }) as XBloggerWhitelistView
    }
  }
}
