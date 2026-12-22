import { nameForMetricKey } from '@capabilities/event-watch/browser'
import type { WebBackfillAnalyst, WebBackfillAnalystReply, WebBackfillAnalystRequest }
  from './marketCalendarWebBackfillDispatch'
import type { CalendarReleaseValueLookup } from '../release-lookup/calendarReleaseValueLookup'
import type { ReleaseValueUnavailableReason } from '../release-lookup/releaseValueEvidence'

/**
 * **日历侧接检索口的唯一一层**（Chief 2026-12-07：接 `createReleaseValueLookupFromHooks` 那一行由日历线落）。
 *
 * 检索本身、校验、理由闭集全在 AI分析 那条线（`release-lookup/`）；这里只做三件小事：
 * 1. 把待跑行的身份翻成检索要的「期望」（国家 / 指标码 / 指标名 / 期次 / 发布日 / 测度）；
 * 2. 把结果翻成调度认的三种结论：**有值**、**网上没有**、**没有可用手段**——三者不许合并；
 * 3. `undefined`（宿主没给 `searchWeb`）与 `not-enabled`（开关/授权/供应商没满足）都归「没有可用手段」：
 *    下一步是去把联网检索接上/打开，不是每小时空转一次。
 */
export type WebBackfillLookupPolicy = Readonly<{
  /** 检索词里用的指标名：优先英文全名（官方发布页是英文），没有就用码。 */
  metricNameOf: (metricKey: string) => string | undefined
}>

export const webBackfillLookupPolicy: WebBackfillLookupPolicy = Object.freeze({
  metricNameOf: (metricKey) => nameForMetricKey(metricKey)?.enFull
})

/**
 * 「没有可用手段」的那几档：宿主没给口子（`host-hook-missing`）、开关关、没授权、供应商没就绪。
 * 四档**分开记**（2026-12-10）：以前全折成一个 `no-means`，真机上「丑牛永远 no-means」查不出原因。
 */
const noMeansReasons: readonly ReleaseValueUnavailableReason[] = [
  'not-enabled', 'host-hook-missing', 'search-disabled', 'not-authorized', 'provider-not-ready'
]
const isNoMeans = (reason: ReleaseValueUnavailableReason): boolean => noMeansReasons.includes(reason)

export function createWebBackfillAnalystFromLookup(input: Readonly<{
  lookup: CalendarReleaseValueLookup | undefined
  policy?: WebBackfillLookupPolicy
  onUnavailable?: (input: Readonly<{ reason: ReleaseValueUnavailableReason | 'no-means' }>) => void
}>): WebBackfillAnalyst {
  const policy = input.policy ?? webBackfillLookupPolicy
  return async (request: WebBackfillAnalystRequest): Promise<WebBackfillAnalystReply> => {
    const lookup = input.lookup
    if (lookup === undefined) {
      input.onUnavailable?.({ reason: 'no-means' })
      return Object.freeze({ kind: 'no-means', reason: 'no-means' })
    }
    const result = await lookup({
      country: request.countryCode,
      metricKey: request.metricKey,
      ...(policy.metricNameOf(request.metricKey) === undefined
        ? {} : { metricName: policy.metricNameOf(request.metricKey)! }),
      period: request.periodKey,
      releaseDate: request.releaseAt.slice(0, 10),
      measure: request.measure
    })
    if (result.state === 'found') {
      return Object.freeze({
        kind: 'found', value: result.evidence.value, sourceType: 'agent-web',
        sourceUrl: result.evidence.url, fetchedAt: result.evidence.fetchedAt, snippet: result.evidence.snippet
      })
    }
    if (isNoMeans(result.reason)) {
      input.onUnavailable?.({ reason: result.reason })
      return Object.freeze({ kind: 'no-means', reason: result.reason })
    }
    // 其余不可得（没找到 / 片段对不上 / 期次不符 / 两个源打架 / 检索出错）都是「这一轮没有」：
    // 按小时重试，理由原样带进审计——不把「网上没有」写成「失败」。
    input.onUnavailable?.({ reason: result.reason })
    return Object.freeze({ kind: 'not-found', reason: result.reason })
  }
}
