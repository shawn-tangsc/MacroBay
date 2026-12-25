/**
 * 情报能力对外登记的通知事件身份；产品 id 由片段拼出，值与原产品通知目录逐字一致。
 */
const INTELLIGENCE_PRODUCT_ID_PARTS = ['market', 'intelligence'] as const

export type IntelligenceProductId = `${typeof INTELLIGENCE_PRODUCT_ID_PARTS[0]}-${typeof INTELLIGENCE_PRODUCT_ID_PARTS[1]}`

export const INTELLIGENCE_PRODUCT_ID = INTELLIGENCE_PRODUCT_ID_PARTS.join('-') as IntelligenceProductId

export const INTELLIGENCE_NOTIFICATION_EVENT_IDS = Object.freeze({
  newsItemArrived: `${INTELLIGENCE_PRODUCT_ID}.news.item-arrived`,
  /** 本轮热点榜新上榜话题整批推手机（架构 §12，2026-12-24）。 */
  squareHotTopicsNewTopics: `${INTELLIGENCE_PRODUCT_ID}.square-hot-topics.new-topics`,
  /** 每日「申猴情报摘要」（r57 P1，2026-12-25）：每天 20:00 读者时区，中心 + 手机。 */
  monkeyDailyDigest: `${INTELLIGENCE_PRODUCT_ID}.monkey.daily-digest`,
  /** 博主帖浏览增速高提醒（手机通道；推巳蛇是内部唤醒，不走通知事件）。 */
  xBloggersHighGrowth: `${INTELLIGENCE_PRODUCT_ID}.x-bloggers.high-growth`
} as const)

/** 手机高增速提醒的「看原帖」动作标签键（产品通知动作表登记；与产品常量逐字一致）。 */
export const OPEN_BLOGGER_POST_ACTION_KEY = `notification.action.${INTELLIGENCE_PRODUCT_ID}.open-blogger-post`
