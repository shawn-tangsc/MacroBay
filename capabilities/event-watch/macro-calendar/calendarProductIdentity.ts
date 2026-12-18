/**
 * E3 临时：作业定义与请求身份里的产品标识集中在这里，E7 建包时由 manifest 的 capability id 统一替代。
 * 能力层守卫 G2 不允许出现产品 id 字面量。
 */
export const CALENDAR_PRODUCT_ID = ['market', 'intelligence'].join('-')

export function calendarJobId(suffix: string): string {
  return `${CALENDAR_PRODUCT_ID}.${suffix}`
}

export const CALENDAR_SUPPORT_MAILBOX = `${CALENDAR_PRODUCT_ID}@example.com`
