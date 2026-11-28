/**
 * 市场这一路的观测行，**有标准行就用标准行的值与状态**（Chief 2026-11-27 第一步）。
 *
 * 起因：看板日列表读的是市场观测行（`marketCalendarPublicQueryService`），而日历页读标准表；
 * 同一场发布在两个地方各有一条记录，观测行那条可能没有值（源这一轮没给），标准行那条有值——
 * 读者看到的就是「卡片有数、列表暂无」。修复不在这里造第二个值来源，而是：
 *
 * - **标准表里存在「同一身份」（国家 + 码 + 期次）的行** → 值与状态一律取标准行，观测行只作来源注脚；
 * - **不存在** → 照旧用观测行自己的值，并把 `coverage` 留在 `observed-unverified`：这条没有经过
 *   官方口径核对，界面据此在行上标「市场 · 未验证」。行不消失。
 *
 * 身份匹配**必须先归一国家码**：身份规范用三位（`USA`），标准表存储用两位（`US`）——
 * 这是身份规范里写死的一条，不归一就会把所有 Narwhal 行都判成「没有标准行」，整个列表被标成未验证
 * （真库上实测过：278 行全标 → 归一后 130 行）。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { narwhalCanonicalIdentityKey, toAlpha2Country } from '../marketCalendarMetricIdentity'
import { calendarValueKey, resolveCalendarManualValues } from '../macroCalendarManualValues'
import { officialFeedIdOf } from '../marketCalendarSourceFeedIds'
import type { MacroCalendarValueOverrides } from '../macroCalendarValueOverrideStore'

/** 标准行投影出去的那几格：值与它自己的观测时刻（时间跟取到值的那一行走，不拿观测行的时刻配标准行的数）。 */
export type StandardProjection = Readonly<{
  providerActual: MarketCalendarEvent['providerActual']
  providerPrevious: MarketCalendarEvent['providerPrevious']
  consensus: MarketCalendarEvent['consensus']
  sourceObservedAt: string
  /**
   * 这一行标准值是**谁写的**。标准表不只装官方行：市场上那几路采集也会把自己的观测双写进去
   * （`wiring/calendarStandardRowsNarwhal.ts`）。所以「有标准行」不等于「经过官方核验」——
   * `coverage` 只在这一列认得出官方 feed 时才升 `available`。
   */
  sourceProviderId: string
}>

/** 按「国家（两位）+ 码 + 期次」查标准行；查不到返回 `undefined`（不是抛错：没有是常态）。 */
export type StandardProjectionLookup = (input: Readonly<{
  countryCode: string
  metricKey: string
  periodKey: string
}>) => StandardProjection | undefined

/**
 * 观测行的规范身份：只认写入端写进 `candidate_key` 的那三段（`国家|码|期次`），**不按标题猜**。
 * 算不出来（讲话、会议、算不出期次的行）就没有身份，也就永远不会去查标准行。
 */
export function observationIdentityOf(candidateKey: unknown): Readonly<{
  countryCode: string
  metricKey: string
  periodKey: string
}> | undefined {
  if (typeof candidateKey !== 'string') return undefined
  const key = narwhalCanonicalIdentityKey(candidateKey)
  if (key === undefined) return undefined
  const [countryCode, metricKey, periodKey] = key.split('|') as [string, string, string]
  if (!countryCode || !metricKey || !periodKey) return undefined
  return { countryCode, metricKey, periodKey }
}

/**
 * 把标准行盖上观测行。**值只从标准行取**，不做字段级混拼：标准行给什么就是什么，
 * 观测行自己的数一律不用（混拼就是第二个值来源）。
 */
export function projectStandardValues(input: Readonly<{
  event: MarketCalendarEvent
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string }> | undefined
  lookup: StandardProjectionLookup | undefined
  /**
   * 读者自己填的「市场预期 / 公布值」+ 这次查询的瞬间：**两个一起给、或者都不给**。
   *
   * 拆成两个可选参数时，「传了覆盖却忘了给时刻」会静默跳过覆盖——铅笔存了值、界面不显示，
   * 而且没有任何报错。合成一个对象之后，那个错误在编译期就过不去。
   */
  manual?: Readonly<{ overrides: MacroCalendarValueOverrides; asOf: string }>
}>): MarketCalendarEvent {
  const { event, identity, lookup, manual } = input
  const readerValues = manual === undefined || identity === undefined
    ? undefined
    : manual.overrides.get(calendarValueKey(identity) ?? '')
  return withStandardValues(event, identity, lookup, readerValues, manual?.asOf)
}

function withStandardValues(
  event: MarketCalendarEvent,
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string }> | undefined,
  lookup: StandardProjectionLookup | undefined,
  readerValues: Readonly<{ consensus?: { displayValue: string }; actual?: { displayValue: string }; updatedAt: string }> | undefined,
  asOf: string | undefined
): MarketCalendarEvent {
  if (identity === undefined || lookup === undefined) return event
  // 身份三位、标准表两位：这一步不归一，整批行都会被判成「没有标准行」。
  const standard = lookup({ ...identity, countryCode: toAlpha2Country(identity.countryCode) })
  if (standard === undefined) return event
  /**
   * 读者填的数在这里生效：**值与来源同一条事实**（`valueSources` 说的是这两个数是谁给的），
   * 优先级与预期差只由 `resolveCalendarManualValues` 判——渲染层与别处都不再判一次。
   */
  const resolved = resolveCalendarManualValues({
    actual: standard.providerActual, consensus: standard.consensus, asOf: asOf ?? '',
    ...(readerValues === undefined ? {} : { override: readerValues })
  })
  return {
    ...event,
    consensus: resolved.consensus,
    providerPrevious: standard.providerPrevious,
    providerActual: resolved.actual ?? standard.providerActual,
    sourceObservedAt: standard.sourceObservedAt,
    /**
     * **只有官方 feed 写的标准行才算核验过**。市场那几路也会双写标准行（Narwhal / 0xrouter），
     * 那种行只是我们自己把观测抄了一遍，说它「已核验」等于替官方背书。判据复用
     * `officialFeedIdOf`（同一处闭集），认不出就保留观测行原来的 `coverage`。
     */
    coverage: officialFeedIdOf(standard.sourceProviderId) === undefined ? event.coverage : 'available',
    ...(resolved.valueSources === undefined ? {} : { valueSources: resolved.valueSources })
  }
}

/**
 * 标准表那一行（只读三格值 + 它自己的观测时刻）。**期次必须一起给**：只按码取会把上个月的数
 * 挂到这一期上——那正是这条缺陷最初的样子。
 */
export function readStandardProjectionFrom(
  database: DatabaseSync,
  input: Readonly<{ countryCode: string; metricKey: string; periodKey: string }>
): StandardProjection | undefined {
  let row: { values_json?: unknown; observed_at?: unknown; source_provider_id?: unknown } | undefined
  try {
    row = database.prepare(`select values_json, observed_at, source_provider_id from mi_calendar_events
      where country_code = ? and metric_key = ? and period_key = ?
      order by scheduled_date desc limit 1`).get(input.countryCode, input.metricKey, input.periodKey) as
      { values_json?: unknown; observed_at?: unknown; source_provider_id?: unknown } | undefined
  } catch {
    // 表还没建（只读旧库、或这一步还没上）＝没有标准行，退回观测行；不是错误。
    return undefined
  }
  if (row === undefined || typeof row.values_json !== 'string' || typeof row.observed_at !== 'string') return undefined
  let parsed: unknown
  try { parsed = JSON.parse(row.values_json) } catch { return undefined }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const values = parsed as Record<string, unknown>
  const shown = (key: string): { displayValue: string } | null =>
    typeof values[key] === 'string' && values[key] !== '' ? { displayValue: values[key] as string } : null
  return {
    providerActual: shown('actual'),
    providerPrevious: shown('previous'),
    consensus: shown('consensus'),
    sourceObservedAt: row.observed_at,
    // 空字符串／缺列都当「认不出是谁写的」：不冒充官方。
    sourceProviderId: typeof row.source_provider_id === 'string' ? row.source_provider_id : ''
  }
}
