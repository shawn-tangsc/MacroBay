import type { OfficialPageState } from './marketCalendarMappingRulesRead'
import { officialSourceStateFor } from './marketCalendarMappingRulesRead'

/**
 * **官网页的读侧判定（带运行时补录）**（Chief 2026-12-10）。
 *
 * 优先级只有这一处：**码表 > 运行时补录 > pending**。
 * - 码表已核实：用码表（补录自动失效——码表更新后旧地址自然不再出现）；
 * - 码表「待核」：补录的那一页才算数；
 * - `official-source-not-public`（会员登录、订阅页）是已核实的事实，**不许被补录顶掉**；
 * - 码表里根本没有这个码：补录就是唯一出处。
 *
 * 单独一个文件只为体积：解析主文件顶在 500 行线上，再加一段就把门禁顶过。
 */
export function officialSourceStateWithOverride(metricKey: string | undefined | null,
  override: Readonly<{ url: string; domain: string; verifiedAt: string }> | undefined): OfficialPageState {
  const state = officialSourceStateFor(metricKey)
  if (override === undefined) return state
  if (state.kind === 'verified') return state
  if (state.kind === 'pending' && state.reason === 'official-source-not-public') return state
  return { kind: 'verified', agency: override.domain, url: override.url, basis: 'web-backfill' }
}
