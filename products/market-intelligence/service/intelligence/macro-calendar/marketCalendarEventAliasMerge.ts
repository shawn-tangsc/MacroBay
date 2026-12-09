import type { StandardMonthRow } from './marketCalendarStandardMonthRead'
import { releaseGroupOfSourceTitle, releaseGroupOfMetricKey } from './marketCalendarReleaseGroupAliases'

/**
 * **同刻同事的两个身份合成一行**（用户 2026-12-09，Chief 定「组内三行、源标题进详情」）。
 *
 * 真库形态（12-10 利率发布）：同一时刻、同一国家、同一件事，库里两条——
 * - `evt.monetary-policy-statement`（名表名「政策声明」）；
 * - `["45315",80609]`（源内身份，源标题「美联储FOMC公布利率决议和经济预期摘要」）。
 * 03:30 的发布会同样成对。
 *
 * 判据（**只这一处**）：
 * 1. 同一国家 + **同一时刻**（`scheduled_at` 完全相同）；日期型（无时刻）不参与；
 * 2. 一条是源内身份行、标题在发布组的别名表里；另一条是**同一发布组**里的码行（`evt.` 选码）；
 * 3. 该「国家 + 时刻」下**恰好一条**这样的码行：两条时判不出源标题归谁，宁可不并。
 *
 * 合并后：源标题挂到留下的码行（`sourceTitle`，详情里显示，信息不丢），源行不再作为一条事件出现；
 * **库里两行都不删**。跨组的同刻两种真发布（加拿大就业 × 美国非农）没有别名，不在此判据内。
 */
export type ReleaseGroupAliasMerge = Readonly<{
  rows: readonly StandardMonthRow[]
  /** 留下来的码行（按 `identityKey`）→ 被并掉的源标题。 */
  sourceTitleByIdentity: ReadonlyMap<string, string>
}>

export function mergeReleaseGroupAliasRows(rows: readonly StandardMonthRow[]): ReleaseGroupAliasMerge {
  const groups = new Map<string, StandardMonthRow[]>()
  for (const row of rows) {
    if (row.scheduledAt === undefined || row.scheduledAt === '') continue
    const key = `${row.countryCode}|${row.scheduledAt}`
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [row])
    else bucket.push(row)
  }
  const dropped = new Set<string>()
  const sourceTitleByIdentity = new Map<string, string>()
  for (const group of groups.values()) {
    /**
     * 只认**事件码行**（`evt.*`）：源标题身份是某一场「事件」的另一个名字，不是某个指标值的。
     * 同一刻同组里还可能有数值行（联邦基金利率）——那是同一场发布的另一个分项，不参与别名合并。
     */
    const codeRows = group.filter((row) => row.identityKind === 'code'
      && row.metricKey.startsWith('evt.')
      && releaseGroupOfMetricKey(row.metricKey) !== undefined)
    if (codeRows.length !== 1) continue
    const target = codeRows[0]!
    const groupOfTarget = releaseGroupOfMetricKey(target.metricKey)
    const sourceRows = group.filter((row) => row.identityKind === 'source'
      && releaseGroupOfSourceTitle(row.sourceLabel ?? row.sourceLabelEn) === groupOfTarget
      && (row.sourceLabel ?? row.sourceLabelEn ?? '').trim() !== '')
    if (sourceRows.length === 0) continue
    const titles = [...new Set(sourceRows.map((row) => (row.sourceLabel ?? row.sourceLabelEn ?? '').trim()))]
    sourceTitleByIdentity.set(target.identityKey, titles.join(' · '))
    for (const row of sourceRows) dropped.add(row.identityKey)
  }
  return Object.freeze({
    rows: Object.freeze(rows.filter((row) => !dropped.has(row.identityKey))),
    sourceTitleByIdentity
  })
}
