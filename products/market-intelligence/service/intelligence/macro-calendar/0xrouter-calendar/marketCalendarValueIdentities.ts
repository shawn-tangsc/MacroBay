import type { DatabaseSync } from 'node:sqlite'

import { toAlpha2Country } from '../marketCalendarMetricIdentity'

/**
 * 读者填的数用的**值身份**：`国家 | 指标码 | 期次`。
 *
 * 今天只有 narwhal 的行自带身份（`candidate_key` 里的三段组）；0xrouter 的行——也就是读者真正在看的
 * 那批——没有任何身份，于是「市场预期 / 公布值」两行的铅笔画不出来（真机 2026-11-28）。
 *
 * 真桥是台账 `mi_calendar_event_source_ids`：`(provider_id, source_event_id) → 三段组`，由标准行写入时
 * 记录（`recordCalendarSourceId`），`onRefreshCompleted → backfillStandardRowsFromObservations` 持续更新。
 * 它按**源事件 id** 记，所以换 locale 不失联（中英两行指向同一身份）。
 */
export type CalendarValueIdentity = Readonly<{ countryCode: string; metricKey: string; periodKey: string }>

/** 台账一次读回的最大键数：SQLite 的参数上限是 999，按 400 分块留出余量。 */
const identityLookupChunk = 400

export type ValueIdentityLookup = (keys: readonly Readonly<{ providerId: string; sourceEventId: string }>[]) =>
  ReadonlyMap<string, readonly CalendarValueIdentity[]>

const keyOf = (providerId: string, sourceEventId: string): string => `${providerId}#${sourceEventId}`

/**
 * 一页一次批量读台账（**`event()` 里 0 次 SQL**）。
 *
 * 返回 `键 → 身份数组`：数组是给歧义判据留的（同一条源事件 id 命中两个不同身份时，宁可没有身份，
 * 也不许挑一个——填错身份会让读者写在 A 上的数出现在 B 上）。台账主键是
 * `(provider_id, source_event_id)`，所以今天数组最多一条；判据仍然写在这里，不是靠主键「应该不会」。
 */
export function readCalendarValueIdentities(database: DatabaseSync, keys: readonly Readonly<{ providerId: string; sourceEventId: string }>[]): Map<string, CalendarValueIdentity[]> {
  const out = new Map<string, CalendarValueIdentity[]>()
  const unique = [...new Set(keys.map((key) => key.sourceEventId))]
  if (unique.length === 0) return out
  const wanted = new Set(keys.map((key) => keyOf(key.providerId, key.sourceEventId)))
  try {
    for (let offset = 0; offset < unique.length; offset += identityLookupChunk) {
      const chunk = unique.slice(offset, offset + identityLookupChunk)
      const rows = database.prepare(`select provider_id, source_event_id, country_code, metric_key, period_key
        from mi_calendar_event_source_ids where source_event_id in (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as Array<{ provider_id: string; source_event_id: string; country_code: string; metric_key: string; period_key: string }>
      for (const row of rows) {
        const key = keyOf(String(row.provider_id), String(row.source_event_id))
        // provider 也在键里：两个来源的源事件 id 可以重名，不按 provider 过滤就会串。
        if (!wanted.has(key)) continue
        const list = out.get(key) ?? []
        const identity = { countryCode: String(row.country_code), metricKey: String(row.metric_key), periodKey: String(row.period_key) }
        if (!list.some((known) => known.countryCode === identity.countryCode && known.metricKey === identity.metricKey && known.periodKey === identity.periodKey)) {
          list.push(identity)
        }
        out.set(key, list)
      }
    }
  } catch {
    // 表还没建（只读旧库）＝没有台账：一条身份都解析不出来，界面照旧没有铅笔。不是错误。
    return new Map()
  }
  return out
}

/**
 * 一行最终用哪个身份。**fail-closed 四条**，全部落在这一处：
 *
 * 1. 台账查不到 → 没有身份；
 * 2. 归一后国家与行上的国家不一致 → 没有身份（真库那条 GB↔AT 冲突就是这么挡掉的）；
 * 3. 三段任一为空 → 没有身份；
 * 4. 同一条源事件 id 命中多条不同身份 → 没有身份（歧义比缺失更坏）。
 *
 * narwhal 的行自带身份，**照旧原样通过**（那条路一个字节都不改）。
 */
export function resolveCalendarValueIdentity(input: Readonly<{
  /** narwhal 的 `candidate_key` 解析结果：有就用它，不再查台账。 */
  ownIdentity?: CalendarValueIdentity | undefined
  /** 台账给的那几条（通常 0 或 1 条）。 */
  ledgerIdentities?: readonly CalendarValueIdentity[] | undefined
  /** 行上的国家码（观测行原样，可能是 `FRA`/`USA`）。 */
  observationCountryCode: string | null | undefined
}>): CalendarValueIdentity | undefined {
  if (input.ownIdentity !== undefined) return input.ownIdentity
  const candidates = input.ledgerIdentities ?? []
  // 同一身份出现两次不算歧义（台账主键本就只留一条，这里对「被调用方拼过两次」也成立）。
  const distinct = candidates.filter((item, index, all) => all.findIndex((known) =>
    known.countryCode === item.countryCode && known.metricKey === item.metricKey && known.periodKey === item.periodKey) === index)
  if (distinct.length !== 1) return undefined
  const identity = distinct[0]!
  if (identity.countryCode.trim() === '' || identity.metricKey.trim() === '' || identity.periodKey.trim() === '') return undefined
  const observationCountry = input.observationCountryCode?.trim()
  if (observationCountry === undefined || observationCountry === '') return undefined
  // 台账写入时已经归一成 alpha-2；行上可能是三位或别名，所以两边都过同一个归一器。
  if (toAlpha2Country(observationCountry.toUpperCase()) !== toAlpha2Country(identity.countryCode.toUpperCase())) return undefined
  return identity
}
