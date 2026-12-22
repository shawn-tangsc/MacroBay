/**
 * 来源健康通知事件 id（data-sources 无 manifest，事件声明暂留产品通知目录）。
 * 产品 id 由片段拼出，值与原产品通知目录逐字一致。
 */
const DATA_SOURCES_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export const DATA_SOURCES_PRODUCT_ID = DATA_SOURCES_PRODUCT_ID_PARTS.join('-')

export const DATA_SOURCES_NOTIFICATION_EVENT_IDS = Object.freeze({
  sourceConsecutiveFailed: `${DATA_SOURCES_PRODUCT_ID}.source.consecutive-failed`,
  sourceStale: `${DATA_SOURCES_PRODUCT_ID}.source.stale`
} as const)
