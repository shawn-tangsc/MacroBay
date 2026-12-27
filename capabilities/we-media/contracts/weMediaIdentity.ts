/**
 * 自媒体能力对外登记的通知事件身份；产品 id 由片段拼出，值与原产品通知目录逐字一致。
 */
const WE_MEDIA_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export const WE_MEDIA_PRODUCT_ID = WE_MEDIA_PRODUCT_ID_PARTS.join('-')

export const WE_MEDIA_NOTIFICATION_EVENT_IDS = Object.freeze({
  postGenerationResult: `${WE_MEDIA_PRODUCT_ID}.post-generation.result`,
  candidateHighScore: `${WE_MEDIA_PRODUCT_ID}.we-media.candidate-high-score`
} as const)
