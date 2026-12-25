import type { DatabaseSync } from 'node:sqlite'

import type { AppendVersionInput, PublishPostState } from '../contracts/publishBoard'
import { groupNameOfPostId } from '../contracts/postGroupName'

/**
 * 「开单即落行」的三个写口（2026-12-13 用户截图：进行中的单打开是「数据未上报」）。
 *
 * 以前 `publish_post` 是**发布那一刻**才建的，所以跑在进行中的单在库里一个字都没有——
 * 抽屉按单号查过去什么都没有，只能落到「数据未上报」。
 *
 * 抽成单独模块只为体积（`publishBoardStore` 顶在 500 行门禁上）。
 * 三件事分开：先建行（`openPostRow`）、按段落推进状态（`setPostStateRow`）、
 * 发布那一刻**补全**开单时那行空版本（`fillOpenedVersionRow`，不再插第二行）。
 */
export function openPostRow(
  database: DatabaseSync,
  input: Readonly<{ id: string; at: number; originRef?: string; originKind?: 'news' | 'hot-topic' | 'reader' | 'candidate' }>
): 'opened' | 'existing' {
  const exists = database.prepare('select 1 as found from publish_post where id = ?').get(input.id)
  if (exists !== undefined) return 'existing'
  database.exec('begin immediate')
  try {
    database.prepare(
      `insert into publish_post (id, created_at, updated_at, origin_kind, origin_ref, group_name, group_fallback, draft_source, state, current_version)
       values (?, ?, ?, ?, ?, ?, 0, 'board', 'writing', 1)`
    ).run(input.id, input.at, input.at, input.originKind ?? 'reader', input.originRef ?? input.id, groupNameOfPostId(input.id) ?? null)
    // v1 空版本：留痕（timeline／开工卡）先往这行写，发布那一刻再补全文。
    database.prepare(
      `insert into publish_post_version (
         post_id, version, created_at, title, body_json, body_text, content_hash,
         segment_positions_json, writer_fallback, origin, editor
       ) values (?, 1, ?, '', '[]', '', '', null, 0, 'writer', 'writer')`
    ).run(input.id, input.at)
    database.exec('commit')
    return 'opened'
  } catch (error) {
    database.exec('rollback')
    // 并发开单撞主键＝已经开过了，按 existing 处理（不抛、不重插）。
    if (String(error).includes('UNIQUE constraint failed')) return 'existing'
    throw error
  }
}

/** 推进数据层状态（writing → review → ready → published）；行不存在返回 absent，不凭空造。 */
export function setPostStateRow(
  database: DatabaseSync,
  postId: string,
  state: PublishPostState,
  at: number
): 'updated' | 'absent' {
  // `published` 不许被退回去：真机回归——帖子 02:24 已 sent，工作流收尾时又写了一次 ready，
  // 屏上就变回「进行中」而手机已经收到。状态只能前进，发布是终点。
  const result = database.prepare("update publish_post set state = ?, updated_at = ? where id = ? and state <> 'published'")
    .run(state, at, postId)
  if (Number(result.changes ?? 0) > 0) return 'updated'
  const exists = database.prepare('select 1 as found from publish_post where id = ?').get(postId)
  return exists === undefined ? 'absent' : 'updated'
}

/**
 * 把真正的定稿填进**开单时那行空版本**。
 *
 * 不碰 `segment_positions_json`：那里已经有逐步写进去的 timeline，补全动作不许把它冲掉。
 */
export function fillOpenedVersionRow(
  database: DatabaseSync,
  input: AppendVersionInput
): 'filled' | 'absent' {
  const exists = database.prepare('select 1 as found from publish_post_version where post_id = ? and version = ?')
    .get(input.postId, input.version)
  if (exists === undefined) return 'absent'
  database.prepare(
    `update publish_post_version set
       title = ?, body_json = ?, body_text = ?, content_hash = ?,
       persona_sentence_pos = ?, persona_text = ?, writer = ?, writer_fallback = ?,
       origin = ?, editor = ?, hook_point = ?, judgment = ?,
       opinion_source_json = ?, counter_evidence_json = ?, invalidation = ?
     where post_id = ? and version = ?`
  ).run(
    input.title, input.bodyJson, input.bodyText, input.contentHash,
    input.personaSentencePos ?? null, input.personaText ?? null, input.writer ?? null,
    input.writerFallback ?? 0, input.origin, input.editor, input.hookPoint ?? null,
    input.judgment ?? null, input.opinionSourceJson ?? null,
    input.counterEvidenceJson ?? '[]', input.invalidation ?? null,
    input.postId, input.version
  )
  return 'filled'
}
