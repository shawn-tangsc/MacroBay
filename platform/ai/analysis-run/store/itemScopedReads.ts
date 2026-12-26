import type { DatabaseSync } from 'node:sqlite'

import type { StoredRow } from './records'

/**
 * 按条目定位分析的只读查询（#103 读侧最小设计 §5.2，2026-12-26）。
 *
 * 只做有界索引查询：不 `listEventGroups()` / `listRuns()` 全量物化，也不读快照、不改表/写入。
 * 放在单独文件是因为 `marketAnalysisRepository.ts` 贴着 500 行门禁。
 */
export function selectRunsForGroup(database: DatabaseSync, eventGroupId: string): StoredRow[] {
  return database.prepare(
    'select * from mi_analysis_runs where event_group_id = ? order by queued_at desc, id desc'
  ).all(eventGroupId) as StoredRow[]
}

/**
 * 显式锚定到某条新闻的事件组（供手动「AI 解读」旧路兼容；手动解读不写账本）：
 * - 旧 `eventRefs` 显式包含该条目；
 * - 或新信号入口的新闻组 `merge_key = signal|news-sentiment|item:<itemId>`；
 * - 或 story 组 `merge_key = signal|news-sentiment|story:<UTC日>:<锚点 itemId>`（锚点就是该条目）。
 *
 * SQL 只做上述有界匹配；调用方再用同一份 `mergeKeyAnchorsItem` 规则兜底过滤（双保险，不认假锚）。
 * 参数重复传 4 次：SQLite 位置参数与 `length(?)/substr(..., -length(?) - 1)` 各自绑定。
 */
export function selectEventGroupsAnchoringItem(database: DatabaseSync, itemId: string): StoredRow[] {
  return database.prepare(
    `select g.* from mi_analysis_event_groups g
     where exists (select 1 from json_each(g.event_refs_json) as event_ref where event_ref.value = ?)
        or g.merge_key = 'signal|news-sentiment|item:' || ?
        or (g.merge_key like 'signal|news-sentiment|story:%'
            and substr(g.merge_key, -length(?) - 1) = ':' || ?)
     order by g.updated_at desc, g.id desc`
  ).all(itemId, itemId, itemId, itemId) as StoredRow[]
}
