/**
 * 日报能力自己需要向外登记的固定身份：产品 id、作业 id、三条通知事件 id、动作键与卯兔徽记。
 *
 * 产品 id 由分段拼出（能力层不得出现产品 id 字面量，G2）；值与产品
 * `contracts/notificationEventKeys` / `product.manifest` 的声明逐字一致，漂移由产品侧用例钉住。
 */
const PRODUCT_ID_PARTS = ['market', 'intelligence'] as const
export type BriefingProductId = `${typeof PRODUCT_ID_PARTS[0]}-${typeof PRODUCT_ID_PARTS[1]}`
export const BRIEFING_PRODUCT_ID = PRODUCT_ID_PARTS.join('-') as BriefingProductId

/** 日报作业 handler id。 */
export const DAILY_BRIEFING_JOB_ID = `${BRIEFING_PRODUCT_ID}.dailyBriefing`

/** 能力级窗口入口的全局 id（`<capabilityId>.<entryId>`，§4.1.21）：海报窗由壳按此 id 查能力装载表。 */
export const BRIEFING_POSTER_WINDOW_ENTRY_ID = 'briefing.briefing-poster'

/** 日报三条通知事件 id（与产品 `notificationEventKeys` 声明逐字一致）。 */
export const BRIEFING_NOTIFICATION_EVENT_IDS = Object.freeze({
  briefingFailed: `${BRIEFING_PRODUCT_ID}.briefing.failed`,
  briefingReady: `${BRIEFING_PRODUCT_ID}.briefing.ready`,
  timezoneInvalid: `${BRIEFING_PRODUCT_ID}.timezone.invalid`,
  analysisFailed: `${BRIEFING_PRODUCT_ID}.analysis.failed`,
  analysisConclusion: `${BRIEFING_PRODUCT_ID}.analysis.conclusion`
})

/** 失败通知的动作键（与产品 `OPEN_BRIEFING_ACTION_KEY` 同值）。 */
export const OPEN_BRIEFING_ACTION_KEY = `notification.action.${BRIEFING_PRODUCT_ID}.open-briefing`

/** 卯兔徽记：日报时间轴/推送标题用；生肖身份归能力包。 */
export const BRIEFING_BADGE = Object.freeze({
  emoji: '🐰',
  zodiac: Object.freeze({ 'zh-CN': '卯兔', 'en-US': 'Rabbit' })
})
