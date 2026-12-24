/**
 * 「当日卯兔简报已列新闻 id」只读契约（r57 每日摘要去重用）。
 *
 * 只读 `dailyBriefings` 的 `document.news.items[].itemId`（不取 macro/候选/其他栏）。
 * `date` 是读者本地日（YYYY-MM-DD），按 `edition_date` 精确匹配、不做时区再换算。
 * `available` 时 `itemIds` 为当日各期/各语言（可按 locale 收窄）的去重并集，可为空；
 * `none` = 读通且确认当日无任何简报；`unavailable` = 读口未接/抛错/超时/形状不符，不得当 none。
 */
export type BriefingListedNewsReadInput = Readonly<{
  date: string
  locale?: 'zh-CN' | 'en-US'
}>

export type BriefingListedNewsResult = Readonly<
  | { state: 'available'; date: string; editionCount: number; itemIds: readonly string[]; readAt: string }
  | { state: 'none'; date: string; readAt: string }
  | { state: 'unavailable'; date: string; reason?: string; readAt: string }
>

export interface BriefingListedNewsReadPort {
  queryDailyBriefingListedNewsIds(input: BriefingListedNewsReadInput): Promise<BriefingListedNewsResult>
}
