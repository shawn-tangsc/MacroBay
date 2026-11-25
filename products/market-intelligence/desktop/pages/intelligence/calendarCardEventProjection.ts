import { providerLifecycleState } from '../../shared/marketCalendarEventLifecycle'
import type { CalendarCardEvent } from './projectUpcomingCalendarCard'
import {
  marketCalendarReleaseGroupByMetricKey, tierOfMetricKey
} from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'

/**
 * Maps the two calendar routes onto the card's event shape.
 *
 * The routes do not describe themselves the same way. An official event view carries an
 * authoritative `lifecycleState` derived by the service, so it is passed through untouched. A
 * 0xRouter event view does not carry one, so its rule is derived from the data the view does publish
 * — named and tested on the product's shared shelf (`shared/marketCalendarEventLifecycle.ts`) rather
 * than as an inline guess inside a renderer hook, because the cross-asset chart reads the same route
 * for its event lines and the two surfaces must not disagree about what "released" means.
 */

/** An official event, which owns its lifecycle; mapped only to the card's field names. */
export function toCardEventFromOfficial(view: Readonly<{
  eventKey: string; titleKey: string; importance?: 'high' | 'medium' | 'low'
  /**
   * 官方腿只有美国这一路（契约把 `countryCode` 钉成字面量 `'US'`）。**照抄它**：
   * 丢掉这一格，卡片就会把「美国的核心 PCE」画成「未知国家」（用户 2026-11-25 看到的那三条）。
   * 名字由装配处按界面语言解好再传（`countryName`），投影不查表。
   */
  countryCode?: string
  countryName?: string
  /** 指标码（有就给分级；官方腿的 `eventKey` 是发布行键，不是码）。 */
  eventNameKey?: string
  /** 三个官方腿的 `sourceId`；卡片按来源启停过滤时用。 */
  providerIds?: readonly string[]
  lifecycleState: 'scheduled' | 'released' | 'cancelled'
  scheduledDate: string; scheduledAt?: string; detectedAt: string
  actual?: Readonly<{ displayValue: string }> | null
  previous?: Readonly<{ displayValue: string }> | null
  consensus?: Readonly<{ displayValue: string }> | null
}>): CalendarCardEvent {
  return {
    eventKey: view.eventKey, titleKey: view.titleKey, importance: view.importance,
    ...(view.countryName ? { countryName: view.countryName } : {}),
    ...(view.countryCode ? { countryCode: view.countryCode } : {}),
    /**
     * 官方腿只有经济指标：有指标码就按码表取分级（码在表里查不到 → `null`，即「未分级」）；
     * **连码都没有**（官方发布行只有 `eventKey` 这种发布键）→ 留 `undefined`：
     * 「判不出分级」不等于「未分级」，两者在筛选时要分开处理。
     */
    tier: view.eventNameKey === undefined
      ? undefined
      : (tierOfMetricKey(view.eventNameKey) ?? null),
    ...(view.providerIds === undefined ? {} : { sourceIds: view.providerIds }),
    // 事件码一路带到行上：卡片认「某一条已知事件」时用它，不用已经本地化过的名字。
    ...(view.eventNameKey === undefined ? {} : { eventNameKey: view.eventNameKey }),
    // The official route only publishes economic indicators; the provider carries its own kind.
    category: 'economic-indicator',
    lifecycleState: view.lifecycleState, scheduledDate: view.scheduledDate,
    scheduledAt: view.scheduledAt, detectedAt: view.detectedAt,
    actual: view.actual ?? null, previous: view.previous ?? null, consensus: view.consensus ?? null
  }
}

/** A 0xRouter event, whose lifecycle this module derives. */
export function toCardEventFromProvider(view: Readonly<{
  eventKey: string; title: string; importance?: 'high' | 'medium' | 'low'
  /** 指标码：只有经济指标行有；事件行是 undefined，分级为 null。 */
  eventNameKey?: string
  eventType: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  countryName?: string | null
  /** 源给的国家码原值；名字查不到时显示它，而不是留空。 */
  countryCode?: string | null
  scheduledAt: string; sourceObservedAt: string
  providerActual?: Readonly<{ displayValue: string }> | null
  providerPrevious?: Readonly<{ displayValue: string }> | null
  consensus?: Readonly<{ displayValue: string }> | null
}>): CalendarCardEvent {
  return {
    eventKey: view.eventKey, titleKey: view.title, importance: view.importance,
    // 指标行按码取分级；事件行（央行活动/金融事件）不在分级表里 → null。
    tier: view.eventType === 'economic-indicator' && view.eventNameKey !== undefined
      ? (tierOfMetricKey(view.eventNameKey) ?? null)
      : null,
    ...(view.countryName ? { countryName: view.countryName } : {}),
    ...(view.countryCode === undefined || view.countryCode === null ? {} : { countryCode: view.countryCode }),
    // `title` 是已本地化的名字，`eventNameKey` 才是身份：两者都带上，卡片各取所需。
    ...(view.eventNameKey === undefined ? {} : { eventNameKey: view.eventNameKey }),
    category: view.eventType,
    lifecycleState: providerLifecycleState(view), scheduledDate: view.scheduledAt.slice(0, 10),
    scheduledAt: view.scheduledAt, detectedAt: view.sourceObservedAt,
    actual: view.providerActual ?? null, previous: view.providerPrevious ?? null, consensus: view.consensus ?? null
  }
}

/**
 * **官方腿的「发布族」→ 标准表的发布组**（用户 2026-11-25：同一场发布在两路各列一遍）。
 *
 * 官方行按发布族合成一条（`核心 PCE`），标准表按指标码逐行（`核心 PCE 年率`）——同一场发布，
 * 两种粒度。判据只用已登记的事实：官方行的 `titleKey` 是族名，市场行的 `eventNameKey` 查发布组表。
 * **族→组没登记的不猜**（`fomc` 这类官方独有、标准表没有对应组），照列。
 */
export const OFFICIAL_FAMILY_RELEASE_GROUP: Readonly<Record<string, string>> = Object.freeze({
  cpi: 'us-cpi',
  'consumer-price-index': 'us-cpi',
  'core-cpi': 'us-cpi',
  pce: 'us-pce',
  'core-pce': 'us-pce',
  gdp: 'us-gdp',
  'employment-situation': 'us-employment-situation'
})

/**
 * 去掉**与标准表同一场发布**的官方行。
 *
 * 只按「发布组 + 同一分钟」判：族→组查得到、且标准表在这个时刻确有该组的行，才认为这一场
 * 已有更细的写法；否则官方行照列（`fomc`、以及标准表还没写进来的发布，都是它自己在撑）。
 * **不是把「未知国家」的行藏掉**：这里判的是「同一场发布重复」，与有没有国家名无关。
 */
export function withoutOfficialDuplicates<T extends Readonly<{ titleKey: string; scheduledAt?: string }>>(
  official: readonly T[],
  market: readonly Readonly<{ eventNameKey?: string; scheduledAt: string }>[]
): readonly T[] {
  const taken = new Set<string>()
  for (const row of market) {
    const group = row.eventNameKey === undefined
      ? undefined
      : marketCalendarReleaseGroupByMetricKey[row.eventNameKey]
    if (group !== undefined) taken.add(`${group}|${row.scheduledAt}`)
  }
  return official.filter((row) => {
    const group = OFFICIAL_FAMILY_RELEASE_GROUP[row.titleKey]
    if (group === undefined) return true
    return !taken.has(`${group}|${row.scheduledAt ?? ''}`)
  })
}
