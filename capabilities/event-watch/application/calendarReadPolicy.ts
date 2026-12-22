/** 月读口的有界读取策略：页数/条数上限（产品 useMarketCalendar 与能力包月读口共用一份）。 */
export const marketCalendarReadPolicy = { maximumEvents: 3000, maximumPages: 3000 } as const
