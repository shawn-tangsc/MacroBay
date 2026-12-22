import calendarPortalText from './calendarPortalText.json'

/**
 * 日历页/事件正文自己的文案形状：从产品文案表 `pages.intelligence.portal.calendar` 摘出的
 * 两语数据（JSON，随包），只提供**类型**给组件 props；值与渲染仍由产品挂载处传入。
 * 旧路径 `desktop/features/macro/economic-calendar/economicCalendarText.ts` 转发此类型。
 */
export type EconomicCalendarText = (typeof calendarPortalText)['zh-CN' | 'en-US']
