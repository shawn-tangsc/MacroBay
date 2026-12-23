import type { DatabaseSync } from 'node:sqlite'

import { releasePickedCandidatesByPost } from './candidatePick'

/**
 * 启动对账：把「空壳在编稿」移出 writing（用户 2026-12-24「这种死数据要怎么办」）。
 *
 * 判据只看事实：`state='writing'` 且**所有版本**都没有任何标题/正文内容（title、body_text 都为空）。
 * 只做启动一次（由 `wirePostBoard` 打开帖子库后调用），不加定时扫描、不叫醒任何 bot。
 *
 * 一口清楚的边界：
 * ```
 * ① 只动 writing；published / review / ready 等其它状态一行不碰；
 * ② 有内容的 writing 单不碰（哪怕只写了一句话）；
 * ③ 记录、版本、候选留痕一律不删：帖子行只前进到 discarded，picked 候选按现有
 *    `releasePickedCandidatesByPost` 规则回 pooled / expired 并留 decision。
 * ```
 */
export type EmptyWritingSweepResult = Readonly<{ discarded: readonly string[]; released: number }>

export function discardEmptyWritingPosts(database: DatabaseSync, nowMs: number): EmptyWritingSweepResult {
  const rows = database.prepare(
    `select p.id
       from publish_post p
      where p.state = 'writing'
        and not exists (
          select 1
            from publish_post_version v
           where v.post_id = p.id
             and (trim(coalesce(v.title, '')) <> '' or trim(coalesce(v.body_text, '')) <> '')
        )
      order by p.created_at asc, p.id asc`
  ).all() as unknown as ReadonlyArray<{ id: string }>
  const mark = database.prepare(
    "update publish_post set state = 'discarded', updated_at = ? where id = ? and state = 'writing'"
  )
  const discarded: string[] = []
  let released = 0
  for (const row of rows) {
    // 先放候选（自带事务），再改状态：中途崩掉时下一次启动还能重试，候选不会永远卡在 picked。
    released += releasePickedCandidatesByPost(database, row.id, nowMs)
    const result = mark.run(nowMs, row.id)
    if (Number(result.changes ?? 0) > 0) discarded.push(row.id)
  }
  return { discarded, released }
}
