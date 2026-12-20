/**
 * 情报能力对外登记的通知事件身份；产品 id 由片段拼出，值与原产品通知目录逐字一致。
 */
const INTELLIGENCE_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export const INTELLIGENCE_PRODUCT_ID = INTELLIGENCE_PRODUCT_ID_PARTS.join('-')

export const INTELLIGENCE_NOTIFICATION_EVENT_IDS = Object.freeze({
  newsItemArrived: `${INTELLIGENCE_PRODUCT_ID}.news.item-arrived`
} as const)
