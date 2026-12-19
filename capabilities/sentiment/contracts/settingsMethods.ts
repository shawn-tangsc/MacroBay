/**
 * sentiment 设置面用到的产品服务方法 id（纯常量）。
 *
 * 包内客户端只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表
 * `products/generated/productServiceRoutes.ts` 完成。
 */
export const SENTIMENT_SETTINGS_METHODS = {
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled',
  setCellSelection: 'intelligence.setCellSelection',
  listProfiles: 'intelligenceSources.listProfiles',
  getSettingsView: 'intelligenceSources.getSettingsView',
  saveProfile: 'intelligenceSources.saveProfile'
} as const

export type SentimentSettingsMethod =
  (typeof SENTIMENT_SETTINGS_METHODS)[keyof typeof SENTIMENT_SETTINGS_METHODS]
