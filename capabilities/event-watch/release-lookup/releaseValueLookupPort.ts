/**
 * 把「网上找某一期读数」接到宿主的口子上——**日历侧唯一该调的那个函数**（2026-12-07）。
 *
 * 三件事在这里合起来，缺一样就一次都不发（fail-closed，与日报那条联网回补同一套口径）：
 * 读者开着联网检索、授权过、供应商就绪；再加上平台给的那支只读搜索。任何一样不给，
 * 返回 `undefined`，调用方据此把待补行当成「这一轮没有可用手段」，而不是「网上没有」。
 *
 * 为什么不在这里自己发请求：网络规矩要求出站走平台适配器（`platformFetch` / 平台检索），
 * 产品代码不自己握 transport。宿主把 `searchWeb` 注进来，这里只负责判断与转发。
 */
import type { WebSearchResponse, WebSearchSearchKeywordsRequest } from '@platform/ai/web-search'
import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'

import {
  createCalendarReleaseValueLookup,
  searchPortFromPlatform,
  type CalendarReleaseValueLookup,
  type ReleaseValueSearchPort
} from './calendarReleaseValueLookup'

/** 宿主能给的联网口子（与日报那条 `WebSearchProductHooks` 同形，不另立一套）。 */
export type ReleaseValueLookupHooks = Readonly<{
  isWebSearchProviderReady?: () => Promise<boolean>
  searchWeb?: (request: WebSearchSearchKeywordsRequest) => Promise<Pick<WebSearchResponse, 'results'>>
  /**
   * 只读正文抓取（2026-12-14）：摘要里没有值时再读一次候选页正文。
   * 与 `searchWeb` 同一条通道、同一份开关与授权；没接线就是「不做这一跳」，不是失败。
   */
  fetchUrls?: (request: import('@platform/ai/web-search').WebSearchFetchUrlsRequest)
    => Promise<Pick<WebSearchResponse, 'results'>>
}>

export type ReleaseValueLookupSettingsView = Readonly<{
  settings: Readonly<{ webSearchEnabled: boolean; webSearchAuthorizedAt?: string | null }>
}>

/**
 * 检索口 + 「此刻能不能用」这两件一起给。**开关判断只写在这里一处**：值回补与时间补齐用的是同一份
 * 联网设置，各写一套迟早一边放行一边拦住（用户 2026-12-10：时间补齐与值回补同一套 hooks）。
 */
/** 「此刻不能发」的四档（写进队列 `last_result` 与日志）：不许再一律记 `no-means`。 */
export const releaseSearchAbsenceReasons = [
  'host-hook-missing', 'search-disabled', 'not-authorized', 'provider-not-ready'
] as const
export type ReleaseSearchAbsenceReason = typeof releaseSearchAbsenceReasons[number]

export type ReleaseSearchAccess = Readonly<{
  searchWeb: ReleaseValueSearchPort
  enabled: () => Promise<boolean>
  /**
   * **现在为什么不能发**：`undefined`＝能发；否则是上面四档之一。
   * 开关/授权/供应商都在请求那一刻现读（读者可能刚改），所以是函数不是值。
   * `host-hook-missing` 在装配时就能定，那种情况本函数直接返回 `undefined`（见下）。
   */
  refusal: () => Promise<ReleaseSearchAbsenceReason | undefined>
}>

export function releaseSearchAccessFromHooks(input: Readonly<{
  hooks: ReleaseValueLookupHooks | undefined
  getSettingsView: () => Promise<ReleaseValueLookupSettingsView>
}>): ReleaseSearchAccess | undefined {
  const searchWeb = input.hooks?.searchWeb
  // 宿主没给口子：装配层就能定性（`host-hook-missing`），不必等到请求那一刻。
  if (searchWeb === undefined) return undefined
  const refusal = async (): Promise<ReleaseSearchAbsenceReason | undefined> => {
    const view = await input.getSettingsView()
    if (!view.settings.webSearchEnabled) return 'search-disabled'
    // 授权是「读者点过那一次同意」；没有授权记录就是没有，不许默认放行。
    if (Boolean(view.settings.webSearchAuthorizedAt) === false) return 'not-authorized'
    const ready = input.hooks?.isWebSearchProviderReady
    if (ready !== undefined && !(await ready())) return 'provider-not-ready'
    return undefined
  }
  return Object.freeze({
    searchWeb: searchPortFromPlatform(searchWeb),
    enabled: async () => (await refusal()) === undefined,
    refusal
  })
}

/**
 * 组装这支取数。返回 `undefined` 表示「此刻没有可用手段」——**不是「网上没有」**，
 * 两者在审计里必须分开（一个该等开关打开，一个该等下一小时重试）。
 */
export function createReleaseValueLookupFromHooks(input: Readonly<{
  hooks: ReleaseValueLookupHooks | undefined
  getSettingsView: () => Promise<ReleaseValueLookupSettingsView>
  now?: () => string
  /** 一次检索的可查痕迹（三档原因）：装配处把产品日志口接进来。 */
  log?: Parameters<typeof createCalendarReleaseValueLookup>[0]['log']
}>): CalendarReleaseValueLookup | undefined {
  const access = releaseSearchAccessFromHooks(input)
  /**
   * 宿主没给口子时**不再返回 `undefined`**（那会让调用方只能记一个笼统的 `no-means`）：
   * 给一支「一调就答 `host-hook-missing`」的 lookup，理由原样进审计。
   */
  if (access === undefined) {
    return createCalendarReleaseValueLookup({
      searchWeb: async () => { throw new Error('release-search-host-hook-missing') },
      enabled: async () => false,
      disabledReason: async () => 'host-hook-missing'
    })
  }
  return createCalendarReleaseValueLookup({
    searchWeb: access.searchWeb,
    enabled: access.enabled,
    disabledReason: access.refusal,
    ...(input.hooks?.fetchUrls === undefined ? {} : {
      fetchUrls: async (request) => input.hooks!.fetchUrls!({ urls: [...request.urls] })
    }),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.log === undefined ? {} : { log: input.log })
  })
}

/**
 * 「这一轮没拿到值」的两种原因，**日历侧记审计时必须分开**（Chief 2026-12-07 定，防两边理解分叉）：
 *
 * - `noMeans`：宿主没给检索口子（`searchWeb` 缺），本函数返回 `undefined`。这不是一次搜索失败，
 *   也不该记成「网上没有」——它该记「没有可用手段」，读者那边的下一步是「把联网检索接上/打开」。
 * - `notEnabled`：接线了，但开关 / 授权 / 供应商这一刻不满足，返回 `{ state: 'unavailable', reason: 'not-enabled' }`。
 *   下一步是等开关打开，不是等新内容。
 *
 * 两者与「真的搜了、网上没有」（`not-found`）是三件事。下面这条守卫把三者钉死：
 * 没有手段不许落成 `not-found`，`noMeans` 也不许混进 lookup 的结果闭集里（它压根没有结果）。
 */
export const releaseValueLookupAbsence = Object.freeze({
  noMeans: 'no-means',
  notEnabled: 'not-enabled'
} as const)

/**
 * 这个能力的工具身份（给 agent 会话用）。名字与 handlerId 都定在这里一处：
 * 注册那一步只允许引用它，不许各处再拼一遍字符串。
 */
export const releaseValueLookupTool = Object.freeze({
  /** agent 看到的名字。 */
  id: 'search_release_value',
  handlerId: `${CALENDAR_PRODUCT_ID}.search-release-value`,
  /**
   * 一次检索最多花多久：检索是外部网络，超过就当这一轮没找到，交给下一小时。
   *
   * 10 秒是**读能力的上限**（能力目录那条守卫：读 5–10 秒、写 10–15 秒）。这里不做例外：
   * 查一期读数本来就是「一次检索 + 读原文」，十秒没回来，早该让下一小时重试，而不是把一次
   * 交互卡住更久。
   */
  timeoutMs: 10_000
} as const)

/**
 * 「搜不到」那一行日志的装配（用户 2026-12-11）：把三档解释收成一行、走产品日志口。
 *
 * 抽成函数只为两件事：装配处（`wiring/calendarReadings.ts`）只留一行调用，
 * 字段名也只写在这里一处（否则换个地方转发又会漏字段）。
 */
export function releaseValueSearchExplainLog(
  log: (level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown>) => void
): NonNullable<Parameters<typeof createCalendarReleaseValueLookup>[0]['log']> {
  return (line) => log('info', line.marker, {
    measure: line.measure, stage: line.stage, results: line.results, top: line.top,
    ...(line.rejected === undefined ? {} : { rejected: line.rejected })
  })
}
