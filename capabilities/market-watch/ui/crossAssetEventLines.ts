import { crossAssetEventFamilyOf } from './crossAssetEventFamilies'
import type {
  CrossAssetEventLine, CrossAssetEventLineEvent, CrossAssetEventLineSource
} from '@capabilities/shared-contracts'

export type { CrossAssetEventLine, CrossAssetEventLineEvent, CrossAssetEventLineSource }
import { isRegisteredReleaseKey } from '@capabilities/event-watch/browser'

/**
 * The calendar events a same-anchor chart can carry, reduced to what a 169-point plot can say.
 *
 * The chart answers "how much did each line move"; these lines answer "what happened there". They are
 * the same events the calendar page lists, read through the same importance rule, and then reduced
 * three ways because the plot is not a calendar:
 *
 * - **High importance only.** A medium or low event has never explained a five-minute move, and drawing
 *   them turns the plot into a fence.
 * - **One line per minute.** The plot's own bar is five minutes wide; clustering at the minute keeps
 *   events that belong together together without fusing neighbours that do not.
 * - **One line per event.** The same release arrives from the official provider and from the aggregate
 *   one. Both are facts about one event, so the line names one of them — the official one, the same
 *   preference the calendar list sorts by — and counts the sources it stands for.
 *
 * A line is **solid once anything in its minute has been published** and **dashed while all of it is
 * still ahead**: the reader has to be able to tell "that dip was the CPI print" from "the CPI print is
 * in two hours", because only one of them explains a move that already happened.
 *
 * **期权到期也画**（用户 2026-11-27：「刚刚经历了期权到期，属于重要指标，应该在图上能看到」）。它不算
 * 某个国家的数据发布——规则生成、每月最后一个周五 08:00 UTC 结算、`GLB`、`financial-event`、而且日历
 * 不给它重要性等级——所以它不靠 `importance` 进来，靠 `kind: 'expiry'`。形状与发布线相同（同一条中性
 * 竖线），名字由悬停给出；区别只在「什么时候算已发生」：它到点就发生，不等任何发布状态。
 */

/** 期权到期的规范事件键（`evt.options-expiry`）：规则生成的月度到期。 */
export const optionsExpiryEventNameKey = 'evt.options-expiry'
export const crossAssetEventLinePolicy = Object.freeze({
  importance: 'high' as const,
  /** The plot carries this many lines at most, newest releases first; the rest are counted, not drawn. */
  maximumLines: 24,
  minuteMs: 60_000
})


export type CrossAssetEventLinesResult = Readonly<{ lines: readonly CrossAssetEventLine[]; collapsed: number }>

/** The title as a dedupe key: spacing, case and punctuation are not what makes two events different. */
function normalizedTitle(title: string): string {
  return title.replace(/[\s·・:：,，.。/／-]/g, '').toLowerCase()
}

/**
 * 同一分钟里"什么算同一条发布"。
 *
 * **已注册**的发布按官方键认（设计 145 §8 B），不按措辞：两条路线对同一次发布的叫法不同，比措辞会把
 * 一条发布画两次；而比"同国同时刻"会把同在 8:30 ET 的 CPI、PPI、零售销售并成一条。其余事件仍是原来
 * 的措辞规则——provider 的长尾发布没有官方键，同一分钟里同名的两条就是同一条。
 */
function lineIdentity(event: CrossAssetEventLineSource): string {
  return isRegisteredReleaseKey(event.titleKey) ? event.titleKey : normalizedTitle(event.title)
}

/** The minute an instant belongs to, as the identity the clustering uses. */
function minuteOf(atMs: number): number {
  return Math.floor(atMs / crossAssetEventLinePolicy.minuteMs)
}

export function crossAssetEventLines(input: Readonly<{
  events: readonly CrossAssetEventLineSource[]
  fromMs: number
  toMs: number
  /**
   * 发布族 id → 读者语言里的族名。**没有这一格就不合并**：屏幕上的名字只能来自文案表，
   * 认不出族名时宁可多列一个测度名，也不许把组 id 或英文码露给读者。
   */
  familyNames?: Readonly<Record<string, string>>
  /** 同一条线上多个名字之间的分隔符。由文案给：写死顿号会让英文界面出现「A、B」。 */
  separator?: string
}>): CrossAssetEventLinesResult {
  const inWindow = input.events.filter(event =>
    (event.importance === crossAssetEventLinePolicy.importance || event.kind === 'expiry') &&
    event.atMs >= input.fromMs && event.atMs <= input.toMs)

  // Dedupe first, inside each minute: the official report of an event and the aggregate report of the
  // same event are one line, and the official one is the one named — the source a reader can check.
  const byIdentity = new Map<string, { representative: CrossAssetEventLineSource; sources: number }>()
  for (const event of inWindow) {
    const identity = `${minuteOf(event.atMs)}:${event.countryCode ?? ''}:${lineIdentity(event)}`
    const existing = byIdentity.get(identity)
    if (!existing) {
      byIdentity.set(identity, { representative: event, sources: 1 })
      continue
    }
    const preferred = existing.representative.source === 'official' || event.source !== 'official' ? existing.representative : event
    byIdentity.set(identity, { representative: preferred, sources: existing.sources + 1 })
  }

  const clusters = new Map<number, { atMs: number; entries: { event: CrossAssetEventLineSource; sources: number }[] }>()
  for (const { representative, sources } of byIdentity.values()) {
    const minute = minuteOf(representative.atMs)
    const cluster = clusters.get(minute) ?? { atMs: minute * crossAssetEventLinePolicy.minuteMs, entries: [] }
    cluster.entries.push({ event: representative, sources })
    clusters.set(minute, cluster)
  }

  const candidates = [...clusters.values()].map(cluster => {
    const events = [...cluster.entries]
      .sort((left, right) => left.event.title.localeCompare(right.event.title))
      .map(({ event }) => Object.freeze({
        eventKey: event.eventKey, title: event.title, countryCode: event.countryCode,
        eventType: event.eventType, lifecycleState: event.lifecycleState, source: event.source,
        ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey })
      }))
    const published = cluster.entries.some(({ event }) => event.lifecycleState === 'released')
    const sources = cluster.entries.reduce((total, entry) => total + entry.sources, 0)
    // 这一分钟里官方与 provider 都在，而 provider 那条没有官方身份（映射缺失或歧义）：两条都保留，
    // 并把"没确认是同一件事"说出来——痕迹留在线上，见 `identityUnconfirmed`。
    const identityUnconfirmed =
      cluster.entries.some(({ event }) => event.source === 'official') &&
      cluster.entries.some(({ event }) => event.source === 'market' && !isRegisteredReleaseKey(event.titleKey))
    /**
     * 名字：同一分钟、同一发布族的 ≥2 条 → 只写一个族名；其余（含单测度族）照旧写各自的测度名。
     *
     * 三件事一起做了：①同一族只出现一次（按标题序第一次遇到时写）；②不再带条数——用户要的就是
     * 「都合并了」；③分隔符由文案给，英文界面不会出现顿号。
     */
    const familyNames = input.familyNames ?? {}
    const familyCounts = new Map<string, number>()
    for (const entry of cluster.entries) {
      const family = crossAssetEventFamilyOf(entry.event)
      if (family !== undefined) familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1)
    }
    const merged = new Set([...familyCounts.entries()]
      .filter(([family, count]) => count >= 2 && typeof familyNames[family] === 'string' && familyNames[family]!.length > 0)
      .map(([family]) => family))
    const separator = input.separator ?? '、'
    const labels: string[] = []
    const emitted = new Set<string>()
    for (const { event } of [...cluster.entries].sort((left, right) => left.event.title.localeCompare(right.event.title))) {
      const family = crossAssetEventFamilyOf(event)
      if (family !== undefined && merged.has(family)) {
        if (emitted.has(family)) continue
        emitted.add(family)
        labels.push(familyNames[family]!)
        continue
      }
      labels.push(event.title)
    }
    const label = labels.join(separator)
    const memberTitles = Object.freeze(events.map(item => item.title))
    // 同一分钟里既有到期又有发布时按发布算：那一分钟的形状是发布解释的，到期只是同刻的规则事件。
    const expiry = cluster.entries.every(({ event }) => event.kind === 'expiry')
    return Object.freeze({
      atMs: cluster.atMs, events: Object.freeze(events), published, label, memberTitles, sources, identityUnconfirmed,
      ...(expiry ? { kind: 'expiry' as const } : {})
    })
  })

  if (candidates.length <= crossAssetEventLinePolicy.maximumLines) {
    return Object.freeze({ lines: Object.freeze(candidates.sort((left, right) => left.atMs - right.atMs)), collapsed: 0 })
  }
  // What already happened comes first when the plot cannot carry everything: a release explains the move
  // beside it, while a wall of scheduled events only says the calendar is busy.
  const kept = [...candidates]
    .sort((left, right) => Number(right.published) - Number(left.published) || left.atMs - right.atMs)
    .slice(0, crossAssetEventLinePolicy.maximumLines)
    .sort((left, right) => left.atMs - right.atMs)
  return Object.freeze({ lines: Object.freeze(kept), collapsed: candidates.length - kept.length })
}
