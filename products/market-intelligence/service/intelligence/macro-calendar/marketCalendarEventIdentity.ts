import { createHash } from 'node:crypto'

/**
 * 日历事件的**稳定身份**：国家｜码｜期间｜首发布日。
 *
 * 抽成独立一层（2026-12-13）：读侧（月页适配、反查）与写侧（覆盖层、网上补录）都用这一个派生。
 * 以前它长在适配器里，于是「按 UUID 反查标准行」只能绕回去 import 适配器——读层依赖渲染层，
 * 迟早有人再抄一份哈希。**一处派生，两处引用**，抄第二份就是下次「存上了、界面上看不到」。
 */
export type CalendarEventIdentity = Readonly<{
  countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string
}>

/**
 * `eventKey` 必须匹配契约的 UUID 形状，而且**不能随机**：读者手动改过的时刻、选中态都挂在
 * 这个键上，随机的话每查一次就是一批新键，改过的时间会自己跳回去。
 *
 * 派生输入只用**稳定身份**（国家｜码｜期间｜**首发布日**）——不带 `scheduled_date`：
 * 源改期时那个值会变，键跟着变，改期覆盖全丢。时薪那对因为首发布日不同，天然是两个键。
 */
export function calendarEventKeyOfIdentity(identity: CalendarEventIdentity): string {
  const digest = createHash('sha256')
    .update(`${identity.countryCode}|${identity.metricKey}|${identity.periodKey}|${identity.firstScheduledDate}`)
    .digest('hex')
  const hex = digest.slice(0, 32).split('')
  hex[12] = '4'                                    // 版本位：形状合规
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8).join('')}-${hex.slice(8, 12).join('')}-${hex.slice(12, 16).join('')}-` +
    `${hex.slice(16, 20).join('')}-${hex.slice(20, 32).join('')}`
}
