import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { INTELLIGENCE_PUBLIC_QUERY_METHODS } from '../contracts/intelligencePublicQueryMethods'
import { isExactDataRecord } from '@capabilities/sentiment'
import { divergenceUnavailable, isCanonicalDivergenceTime, isMarketDivergenceResult } from '@capabilities/market-watch/browser'
import { isCanonicalSignalTime } from '@capabilities/briefing/browser'
import type { ModuleSignalRead } from '@capabilities/briefing/browser'

export const PRODUCT_ID = 'market-intelligence'

export function registerIntelligencePublicQueryIpc(
  register: ProductIpcRegistrar,
  jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule
): void {
  const publicQueryService = () => intelligenceModule.publicQueryService

  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryMarketDivergence, async (payload) => {
    try {
      const input = asMarketDivergenceInput(payload)
      // The three faults are kept apart so a reader (and a developer) can tell which layer refused.
      if (!input) return divergenceUnavailable('bad-payload')
      const value = await publicQueryService().queryMarketDivergence(input)
      return isMarketDivergenceResult(value, input.asOf) ? value : divergenceUnavailable('bad-answer')
    } catch { return divergenceUnavailable('query-failed') }
  })

  /**
   * The signals with each one's analysis state beside them — the one read the two cards use.
   *
   * It was a separate method while the callers switched over; the old plain-signal method is gone
   * now, so there is exactly one door and no second shape to keep in step. Registered here means it
   * must also be in the startup baseline in the same change — a registered method missing from that
   * list is an app that refuses to start.
   */
  register(PRODUCT_ID, INTELLIGENCE_PUBLIC_QUERY_METHODS.queryModuleSignalRead, async (payload) => {
    // 牌子的判定**固定 24 小时**（用户 2026-11-08 10:4x 定）：那颗牌子是「现在怎么样」的
    // 状态指示，三天前的命中挂到标题边，读者会当成刚发生。历史归图，现状归标题。
    if (!isExactDataRecord(payload, ['asOf']) || !isCanonicalSignalTime(payload.asOf)) {
      return { state: 'unavailable', failureCode: 'invalid-as-of' } satisfies ModuleSignalRead
    }
    try {
      return await publicQueryService().queryModuleSignalRead({ asOf: payload.asOf })
    } catch {
      return { state: 'unavailable', failureCode: 'query-failed' } satisfies ModuleSignalRead
    }
  })

}

/** Exported for its guard test: the payload shape is what broke the two-pass read once. */
export function asMarketDivergenceInput(value: unknown): { asOf: string } | undefined {
  if (!isExactDataRecord(value, ['asOf'])) return undefined
  return isCanonicalDivergenceTime(value.asOf) ? { asOf: value.asOf } : undefined
}
