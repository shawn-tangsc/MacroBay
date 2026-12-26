import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { selectEventGroupsAnchoringItem, selectRunsForGroup } from './itemScopedReads'

/**
 * #103 读侧最小设计 §5.2/§5.6（2026-12-26）：按条目/组的有界只读查询。
 * 只测 SQL 形状：eventRefs 锚 / item 锚 / story 锚命中，其它条目的 story 与其它模块不命中；
 * 组内 run 按 queued_at desc, id desc。
 */
function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(`create table mi_analysis_event_groups (id text primary key, merge_key text not null, event_refs_json text not null, updated_at text);
           create table mi_analysis_runs (id text primary key, event_group_id text not null, queued_at text not null);`)
  const insertGroup = db.prepare('insert into mi_analysis_event_groups (id, merge_key, event_refs_json, updated_at) values (?,?,?,?)')
  insertGroup.run('g-legacy', 'sentiment|item-a', '["item-a"]', '2026-12-26T10:00:00Z')
  insertGroup.run('g-item', 'signal|news-sentiment|item:item-a', '[]', '2026-12-26T09:00:00Z')
  insertGroup.run('g-story', `signal|news-sentiment|story:2026-12-26:item-a`, '[]', '2026-12-26T08:00:00Z')
  insertGroup.run('g-story-b', 'signal|news-sentiment|story:2026-12-26:item-b', '[]', '2026-12-26T07:00:00Z')
  insertGroup.run('g-market', 'signal|market-state|item-a', '[]', '2026-12-26T06:00:00Z')
  const insertRun = db.prepare('insert into mi_analysis_runs (id, event_group_id, queued_at) values (?,?,?)')
  insertRun.run('r-1', 'g-item', '2026-12-26T09:00:00Z')
  insertRun.run('r-2', 'g-item', '2026-12-26T09:30:00Z')
  insertRun.run('r-0', 'g-item', '2026-12-26T09:30:00Z')
  return db
}

describe('itemScopedReads：按条目/组的只读查询（不 listRuns/listEventGroups 全量）', () => {
  it('listEventGroupsAnchoringItem：eventRefs / item 锚 / story 锚命中；别的条目与别的模块不命中', () => {
    const db = database()
    const ids = selectEventGroupsAnchoringItem(db, 'item-a').map(row => String(row.id)).sort()
    expect(ids).toEqual(['g-item', 'g-legacy', 'g-story'])
    expect(selectEventGroupsAnchoringItem(db, 'item-b').map(row => String(row.id))).toEqual(['g-story-b'])
    // 非新闻前缀的 `signal|market-state|item:item-a` 不算新闻锚
    expect(selectEventGroupsAnchoringItem(db, 'item-a').map(row => String(row.id))).not.toContain('g-market')
    // 前缀相似但锚不同的 story 不因后缀匹配被误认（item-a 也不会命中 g-story-b）
    db.close()
  })

  it('listRunsForGroup：只取该组 run，按 queued_at desc, id desc', () => {
    const db = database()
    const ids = selectRunsForGroup(db, 'g-item').map(row => String(row.id))
    expect(ids).toEqual(['r-2', 'r-0', 'r-1'])
    expect(selectRunsForGroup(db, 'g-nonexistent')).toEqual([])
    db.close()
  })
})
