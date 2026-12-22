import type { MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'

/**
 * 期权到期那一行在卡片上的合计文案（口径与产品 `optionsExpiryDayCopy` 同一份）。
 *
 * 金额格式化走注入（产品挂载处传全仓统一的 `formatDashboardNotional`），能力包不复制格式化规则。
 * 状态词、标题与 ⓘ 文案仍按调用方给的 `resolveKey` 解析，键留在产品文案表。
 */
export const optionsExpiryCopyBase = 'pages.intelligence.portal.calendar.optionsExpiry'

/**
 * 标准表里期权主到期那一行的事件码（08:00 那个）。**数值位挂在它上面**，不另起一行——
 * 同一天两个名字、两个日期，读者会以为是两件事。码表那边（`marketCalendarCodeNames`）也有这个键，
 * 用例里交叉断言，改一边另一边会红。
 */
export const optionsExpiryEventKey = 'evt.options-expiry'

/**
 * 这条事件是不是期权到期那一行（判据只此一处）：事件码等于 `optionsExpiryEventKey`。
 * 产品页与抽屉都问这里，不在调用处各写一遍比较。
 */
export function isOptionsExpiryEvent(event: Readonly<{ eventNameKey?: string }>): boolean {
  return event.eventNameKey === optionsExpiryEventKey
}

export const optionsExpiryStateWordKey = Object.freeze({
  'not-collected': 'notConnected',
  unreadable: 'temporarilyUnreadable',
  'missing-underlying-price': 'notProvided'
} as const)

/**
 * 卡片上**合计**那一位：一个数（BTC + ETH）或三个「没有数字」的词之一。
 */
export type OptionsExpiryTotalCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  title: string
  venue: string
  value: string
  help?: string
}>

export function optionsExpiryTotalCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string,
  formatNotional: (value: number) => string
): OptionsExpiryTotalCopy {
  const venue = resolveKey(`${optionsExpiryCopyBase}.venueOnly`)
  const month = Number(entry.day.slice(5, 7))
  const quarterly = month === 3 || month === 6 || month === 9 || month === 12
  const title = resolveKey(`${optionsExpiryCopyBase}.title.${quarterly ? 'quarterly' : 'monthly'}`)
  const value = entry.state !== 'available'
    ? resolveKey(`${optionsExpiryCopyBase}.${optionsExpiryStateWordKey[entry.state]}`)
    : entry.totalNotionalUsd === undefined
      ? resolveKey(`${optionsExpiryCopyBase}.notProvided`)
      : formatNotional(entry.totalNotionalUsd)
  const caveat = resolveKey(`${optionsExpiryCopyBase}.caveat`)
  return caveat === ''
    ? { state: entry.state, title, venue, value }
    : { state: entry.state, title, venue, value, help: caveat }
}
