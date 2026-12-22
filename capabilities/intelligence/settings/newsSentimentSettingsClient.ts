import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type { NewsSentimentSettings, NewsSentimentSettingsView } from '../schema/newsSentiment'

/**
 * intelligence 设置面（内容处理）的能力自有客户端（2026-12-19 S2）：不写产品 id、不 import 产品。
 *
 * 只写方法 id；实际路由由平台 `invokeRegisteredMethod` 查生成的 `method → productId` 表。
 * 方法与收到的 payload 与旧产品客户端逐值相同（同一份 IPC 服务、同一份 shape）。
 */
const METHODS = Object.freeze({
  getSettings: 'intelligence.getNewsSentimentSettings',
  saveSettings: 'intelligence.saveNewsSentimentSettings'
} as const)

export type NewsSentimentSettingsClient = Readonly<{
  getSettings: () => Promise<NewsSentimentSettingsView>
  saveSettings: (patch: Partial<NewsSentimentSettings>) => Promise<NewsSentimentSettingsView>
}>

export function createNewsSentimentSettingsClient(): NewsSentimentSettingsClient {
  return {
    async getSettings() {
      return await invokeRegisteredMethod(METHODS.getSettings) as NewsSentimentSettingsView
    },
    async saveSettings(patch) {
      return await invokeRegisteredMethod(METHODS.saveSettings, patch) as NewsSentimentSettingsView
    }
  }
}
