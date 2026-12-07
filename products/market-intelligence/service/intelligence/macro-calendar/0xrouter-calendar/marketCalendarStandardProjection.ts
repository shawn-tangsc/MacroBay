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
import { mergeWebBackfillValues, parseWebBackfillJson, type CalendarWebBackfillByMeasure }
  from '../macroCalendarWebBackfillValues'
import { officialFeedIdOf } from '../marketCalendarSourceFeedIds'
import type { MacroCalendarValueOverrides } from '../macroCalendarValueOverrideStore'

/** 标准行投影出去的那几格：值与它自己的观测时刻（时间跟取到值的那一行走，不拿观测行的时刻配标准行的数）。 */
/** 值身份（三段组）：报错时带上是哪一行，但不带任何值——值可能还没核验，不进日志。 */
export type StandardProjectionIdentity = Readonly<{ countryCode: string; metricKey: string; periodKey: string }>

/**
 * 读标准值**失败**（结构坏、坏 JSON、字段类型不符）。**不许吞成「没有标准行」**（架构师 2026-11-28）：
 * 「没有这一行」是旧库/新发布期的正常状态，而「读不了」是整页级事实——吞了它，界面会拿观测值
 * 冒充标准值，且没有任何地方看得出异常。
 *
 * `stage` 说明坏在哪一步：`prepare`（查询本身抛错，如缺列）、`shape`（字段类型不符）、`json`（`values_json` 解析失败）。
 */
export class StandardProjectionReadError extends Error {
  readonly stage: 'prepare' | 'shape' | 'json'
  readonly sqliteCode: string | undefined
  readonly identity: StandardProjectionIdentity
  constructor(stage: 'prepare' | 'shape' | 'json', identity: StandardProjectionIdentity, options: Readonly<{ sqliteCode?: string; cause?: unknown }> = {}) {
    super(`standard-projection-read-failed:${stage}`, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'StandardProjectionReadError'
    this.stage = stage
    this.sqliteCode = options.sqliteCode
    this.identity = identity
  }
}

/** 旧库还没跑迁移＝这张表不存在，属于**支持的状态**：当成「没有标准行」，不是错误。 */
function isMissingTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : ''
  return /no such table/i.test(message)
}

function sqliteCodeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

/**
 * 值来源集合列：JSON 数组。坏形状按空处理会被当成「旧行」而保留原 coverage——那是一种静默降级，
 * 所以这里**上抛**（与 values_json 同一档：结构坏了就是读不了）。
 */
export function readValueSourceProviders(raw: unknown): readonly string[] {
  if (raw === null || raw === undefined) return []
  if (typeof raw !== 'string') throw new StandardProjectionReadError('shape', { countryCode: '', metricKey: '', periodKey: '' })
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch (error) { throw new StandardProjectionReadError('json', { countryCode: '', metricKey: '', periodKey: '' }, { cause: error }) }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== 'string')) {
    throw new StandardProjectionReadError('shape', { countryCode: '', metricKey: '', periodKey: '' })
  }
  return Object.freeze(parsed as string[])
}

export type StandardProjection = Readonly<{
  providerActual: MarketCalendarEvent['providerActual']
  providerPrevious: MarketCalendarEvent['providerPrevious']
  consensus: MarketCalendarEvent['consensus']
  sourceObservedAt: string
  /**
   * 这一行的值**被哪些来源写过值**（append-only 并集，迁移 27）。
   *
   * `source_provider_id` 是 last-write-wins，回答不了「这些数是谁给的」：官方后写一次，
   * 前面市场写的值并没有消失，但单值只剩下官方。标记按集合判，所以这里保留整个集合。
   */
  valueSourceProviders: readonly string[]
  /** 这一行的**网上回补值**（按测度）；缺省＝没有回补值（旧投影/夹具不必补这个键）。 */
  webBackfill?: CalendarWebBackfillByMeasure
}>

/** 按「国家（两位）+ 码 + 期次」查标准行；查不到返回 `undefined`（不是抛错：没有是常态）。 */
/**
 * **「市场 · 未验证」的判据，只有这一处**（界面设计 2026-11-28：同一份事实有两条读取路径——
 * 市场观测投影与日历页当日列表——两处各写一次，就是标记随采集顺序翻转的成因）。
 *
 * 规则：集合为空（旧行还没回填）→ 用调用方给的 `fallback`；集合非空且全是官方源 → `available`；
 * 否则 `observed-unverified`。**粘性**：集合只增不减，所以市场源写过值就永不回到「已核验」。
 */
export function coverageForValueSources(
  providers: readonly string[],
  fallback: 'available' | 'observed-unverified'
): 'available' | 'observed-unverified' {
  if (providers.length === 0) return fallback
  return providers.every((providerId) => officialFeedIdOf(providerId) !== undefined) ? 'available' : 'observed-unverified'
}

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
  /**
   * **官方值 > 网上回补**：官方那个测度有值就用官方的，没有才用回补（优先级只在
   * `mergeWebBackfillValues` 一处判）。读者手填再盖在上面（既有口径：手填 > 源值）。
   */
  const merged = mergeWebBackfillValues({
    official: { actual: standard.providerActual, previous: standard.providerPrevious, consensus: standard.consensus },
    backfill: standard.webBackfill ?? {}
  })
  const resolved = resolveCalendarManualValues({
    actual: merged.values.actual ?? null, consensus: merged.values.consensus ?? null, asOf: asOf ?? '',
    ...(readerValues === undefined ? {} : { override: readerValues })
  })
  // 三档来源：手填盖住的一侧标 manual，否则回补那一侧标 web-backfill；回补来源只挂在真正显示它的那一侧。
  const sides: Partial<Record<'actual' | 'previous' | 'consensus', 'manual' | 'web-backfill'>> = {}
  for (const measure of ['actual', 'consensus'] as const) {
    if (resolved.valueSources?.[measure] === 'manual') sides[measure] = 'manual'
    else if (merged.sources[measure] === 'web-backfill') sides[measure] = 'web-backfill'
  }
  if (merged.sources.previous === 'web-backfill') sides.previous = 'web-backfill'
  const webBackfill = Object.freeze(Object.fromEntries(
    (['actual', 'previous', 'consensus'] as const)
      .filter((measure) => sides[measure] === 'web-backfill' && merged.provenance[measure] !== undefined)
      .map((measure) => [measure, merged.provenance[measure]!])
  )) as NonNullable<MarketCalendarEvent['webBackfill']>
  return {
    ...event,
    consensus: resolved.consensus,
    providerPrevious: merged.values.previous ?? standard.providerPrevious,
    providerActual: resolved.actual ?? merged.values.actual ?? standard.providerActual,
    sourceObservedAt: standard.sourceObservedAt,
    /**
     * **标记按「写过值的来源集合」判，而且粘性**：集合里出现任一非官方源 → 未验证；
     * 集合非空且全是官方源 → 已核验；集合为空（旧行还没回填）→ 保留观测行原来的 `coverage`。
     *
     * 为什么不能只读单值：值是 `json_patch` 合并写进去的，官方后写一次就把 `source_provider_id`
     * 盖成官方，可之前市场写的那几个数还在这一行里——标记于是随采集顺序翻转。
     */
    coverage: coverageForValueSources(standard.valueSourceProviders, event.coverage),
    ...(Object.getOwnPropertyNames(sides).length === 0
      ? {} : { valueSources: Object.freeze({ ...sides, ...(resolved.valueSources?.updatedAt === undefined
        ? {} : { updatedAt: resolved.valueSources.updatedAt }) }) }),
    ...(Object.getOwnPropertyNames(webBackfill).length === 0 ? {} : { webBackfill })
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
  const identity: StandardProjectionIdentity = { countryCode: input.countryCode, metricKey: input.metricKey, periodKey: input.periodKey }
  let row: { values_json?: unknown; observed_at?: unknown; value_source_providers?: unknown
    web_backfill_json?: unknown } | undefined
  try {
    row = database.prepare(`select values_json, observed_at, value_source_providers, web_backfill_json from mi_calendar_events
      where country_code = ? and metric_key = ? and period_key = ?
      order by scheduled_date desc limit 1`).get(input.countryCode, input.metricKey, input.periodKey) as
      { values_json?: unknown; observed_at?: unknown; value_source_providers?: unknown
        web_backfill_json?: unknown } | undefined
  } catch (error) {
    // 只有「表还没建」是合法的「没有标准行」（旧库还没迁移）。其余一切——缺列、其它 prepare 抛错——
    // 都是**读不了**，必须上抛：吞掉它就是拿观测值冒充标准值。
    if (isMissingTable(error)) return undefined
    const sqliteCode = sqliteCodeOf(error)
    throw new StandardProjectionReadError('prepare', identity, { ...(sqliteCode === undefined ? {} : { sqliteCode }), cause: error })
  }
  if (row === undefined) return undefined
  // 有行但字段类型不符＝结构坏了，不是「这一行没值」。
  if (typeof row.values_json !== 'string' || typeof row.observed_at !== 'string') throw new StandardProjectionReadError('shape', identity)
  let parsed: unknown
  try { parsed = JSON.parse(row.values_json) } catch (error) { throw new StandardProjectionReadError('json', identity, { cause: error }) }
  // `{}` 是合法的「有行、没值」；非对象（数组/字符串/数字）是坏数据。
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new StandardProjectionReadError('json', identity)
  const values = parsed as Record<string, unknown>
  const shown = (key: string): { displayValue: string } | null =>
    typeof values[key] === 'string' && values[key] !== '' ? { displayValue: values[key] as string } : null
  return {
    providerActual: shown('actual'),
    providerPrevious: shown('previous'),
    consensus: shown('consensus'),
    sourceObservedAt: row.observed_at,
    // 空字符串／缺列都当「认不出是谁写的」：不冒充官方。
    valueSourceProviders: readValueSourceProviders(row.value_source_providers),
    webBackfill: parseWebBackfillJson(row.web_backfill_json)
  }
}
