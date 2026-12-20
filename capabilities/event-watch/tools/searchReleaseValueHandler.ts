/**
 * `search_release_value` 的 handler：把 agent 的那一问转给检索口，并把**三种「没拿到」分开**。
 *
 * 三条边界（Chief 2026-12-07 派这一笔时定的）：
 * 1. 这不是自动回补链的一环。日历侧的自动回补由服务函数直调、不经模型；这里服务的是
 *    「人工追问 / 现场核数」：分析助手要看某一期到底印了多少。
 * 2. 检索口只有一处装配逻辑（`createReleaseValueLookupFromHooks`），这里**不自己发请求**，
 *    也不自己判开关：宿主没给 `searchWeb` 时它返回 `undefined`，这里如实回答 `no-means`。
 * 3. `no-means` 与 `not-found` 不许合并：前者是「这台机器没有可用手段」，后者是「真搜过、网上没有」。
 *    读者按前者去把联网接上，按后者等下一轮——写成同一句话会让人一直重试一个没接的口子。
 */
import {
  createReleaseValueLookupFromHooks,
  releaseValueLookupAbsence,
  type ReleaseValueLookupHooks,
  type ReleaseValueLookupSettingsView
} from '../release-lookup/releaseValueLookupPort'
import type {
  ReleaseValueEvidence,
  ReleaseValueExpectation,
  ReleaseValueMeasure,
  ReleaseValueUnavailableReason
} from '../release-lookup/releaseValueEvidence'

export type SearchReleaseValueInput = Readonly<{
  country: string
  metricKey: string
  metricName?: string
  /** 要查的那一期 `YYYY-MM`（不是上一期）。 */
  period: string
  /** 发布日 `YYYY-MM-DD`（发布市场本地日）。 */
  releaseDate: string
  measure: ReleaseValueMeasure
}>

/**
 * `state` 与检索侧的闭集**不是同一个字段空间**：`no-means` 只出现在这里，永远不进 `reason`。
 * 混进去就等于对模型说「搜过了」，而它压根没发出去。
 */
export type SearchReleaseValueOutput =
  | Readonly<{ state: 'found'; evidence: ReleaseValueEvidence }>
  | Readonly<{ state: 'unavailable'; reason: ReleaseValueUnavailableReason }>
  | Readonly<{ state: 'no-means' }>

/**
 * 宿主平台 hooks 与联网设置读口由装配处注入（包内不读产品全局）。
 * 每次调用都现读一次设置视图，不缓存——长跑里开关可能被关掉。
 */
export type SearchReleaseValueDeps = Readonly<{
  hooks: ReleaseValueLookupHooks | undefined
  getSettingsView: () => Promise<ReleaseValueLookupSettingsView>
}>

export async function handleSearchReleaseValue(
  input: unknown,
  deps: SearchReleaseValueDeps
): Promise<SearchReleaseValueOutput> {
  const asked = (input ?? {}) as SearchReleaseValueInput

  // 与日历后台作业同一个 hooks 来源、同一份联网设置（开关 / 授权 / 供应商就绪）：
  // 长跑里开关可能被关掉，所以每次调用都重新取一次 view，不缓存。
  const lookup = createReleaseValueLookupFromHooks({
    hooks: deps.hooks,
    getSettingsView: deps.getSettingsView
  })
  if (lookup === undefined) {
    return Object.freeze({ state: releaseValueLookupAbsence.noMeans as 'no-means' })
  }

  const expectation: ReleaseValueExpectation = {
    country: asked.country,
    metricKey: asked.metricKey,
    ...(asked.metricName === undefined ? {} : { metricName: asked.metricName }),
    period: asked.period,
    releaseDate: asked.releaseDate,
    measure: asked.measure
  }
  return lookup(expectation)
}
