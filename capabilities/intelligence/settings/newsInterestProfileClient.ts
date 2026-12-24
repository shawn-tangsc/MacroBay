import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
import type { NewsInterestProfile, NewsInterestProfileSaveInput } from '../contracts/newsInterestProfile'

/**
 * 情报黑市设置面 · 关注方向（r57 P1-3）的能力自有客户端。
 *
 * 与 `newsSentimentSettingsClient.ts` 同一取法：只写方法 id，实际路由由平台
 * `invokeRegisteredMethod` 查生成的 `method → productId` 表；不写产品 id、不 import 产品。
 */
export type NewsInterestProfileClient = Readonly<{
  getProfile: () => Promise<NewsInterestProfile>
  saveProfile: (input: NewsInterestProfileSaveInput) => Promise<NewsInterestProfile>
}>

export function createNewsInterestProfileClient(): NewsInterestProfileClient {
  return {
    async getProfile() {
      return await invokeRegisteredMethod(INTELLIGENCE_IPC_CHANNELS.getNewsInterestProfile) as NewsInterestProfile
    },
    async saveProfile(input) {
      return await invokeRegisteredMethod(INTELLIGENCE_IPC_CHANNELS.saveNewsInterestProfile, input) as NewsInterestProfile
    }
  }
}
