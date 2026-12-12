import type { GroupReadFailureKind, GroupRoomRef, GroupTailResult } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupRead'

import { parseFetchedDraft } from './postWorkflowPrompts'

/**
 * 这一轮的材料从哪儿来（2026-12-13 架构师定，Chief 派给本线接线）。
 *
 * 过去：问主 Bot「写完了吗」，再从它的回话里抠 `<稿>`——转述会摘要、会被截、必须照格式写，
 * 任何一环丢了就只剩「没交稿」。现在：**先读群的原文**（`readGroupTail`），宿主那一问退化成闹钟。
 *
 * 三态**不许合成一句话**（这是本模块存在的唯一理由）：
 * - `material: 'group'` —— 我们读到了群原文，稿从原文里认出；
 * - `material: 'relay'` —— 群读不到（或原文里认不出稿），退回去问宿主转述；
 * - `material: 'none'`  —— 群读得到、但确实没有可用的东西。
 *
 * `groupRead` 再细分「读不到」的那几种（`kind` 有值 ＝ 我们没读到，不是群里没交）。
 * **不做内容判断**：认稿只认 `<稿>…</稿>` 这个信封形状（与取稿同一把尺子），不读语义。
 */
export type GroupMaterialKind = 'group' | 'relay' | 'none'

export type GroupMaterial = Readonly<{
  material: GroupMaterialKind
  /** 群读结果：`ok` 且空 = 真的没交；`ok` 有内容 = 交过东西；有 kind = 我们没读到。 */
  groupRead: Readonly<{ kind: 'ok' | 'empty' | GroupReadFailureKind; lines: number }>
  /** 从群原文里认出（或没认出）的整篇稿。 */
  draft?: string
  /** 群原文拼起来后的文本（认稿用；也留给上层留痕）。 */
  text: string
  /** 群 id：第一次读到就回填进 `publish_post.group_room_id`，之后按 id 读，不再按名。 */
  roomId?: string
}>

/** 一条群原文拼成一段：`谁 · 原文`，行序即群序。 */
export function groupTailText(result: Extract<GroupTailResult, { ok: true }>): string {
  return result.lines.map((line) => (line.who === '' ? line.text : `${line.who} · ${line.text}`)).join('\n')
}

/**
 * 读一轮材料。**只读、只认信封**：读失败一律带具名的 kind 返回，绝不返回「空」冒充「没人说话」。
 */
export async function readGroupMaterial(input: Readonly<{
  readTail?: (input: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
  groupName: string
  /** 已经回填过的群 id；有就按 id 读（重名也读得对）。 */
  roomId?: string
  limit?: number
}>): Promise<GroupMaterial> {
  if (input.readTail === undefined) {
    return Object.freeze({ material: 'relay' as const, groupRead: Object.freeze({ kind: 'shape-changed' as const, lines: 0 }), text: '' })
  }
  const ref = input.roomId === undefined ? { name: input.groupName } : { roomId: input.roomId }
  let result: GroupTailResult
  try {
    result = await input.readTail({ ref, ...(input.limit === undefined ? {} : { limit: input.limit }) })
  } catch (error) {
    // 端口自己抛（不该发生）：按「没读到」处理，带具名 kind，不当成空群。
    return Object.freeze({
      material: 'relay' as const,
      groupRead: Object.freeze({ kind: 'read-failed' as const, lines: 0 }),
      text: '',
      ...(error instanceof Error ? {} : {})
    })
  }
  if (!result.ok) {
    return Object.freeze({ material: 'relay' as const, groupRead: Object.freeze({ kind: result.kind, lines: 0 }), text: '' })
  }
  const text = groupTailText(result)
  if (result.lines.length === 0) {
    return Object.freeze({
      material: 'none' as const, groupRead: Object.freeze({ kind: 'empty' as const, lines: 0 }), text: '', roomId: result.roomId
    })
  }
  const draft = parseFetchedDraft(text)
  return Object.freeze({
    material: draft === undefined ? 'relay' as const : 'group' as const,
    groupRead: Object.freeze({ kind: 'ok' as const, lines: result.lines.length }),
    ...(draft === undefined ? {} : { draft }),
    text,
    roomId: result.roomId
  })
}

/**
 * 往轮询里传的三件：读口、已回填的群 id、第一次读到 id 时回填。
 * 单独一处（2026-12-13）：这三行原本摊在 `postWorkflow.ts` 的调用点上，把那个已超基线的文件又顶高了。
 */
export function groupMaterialInputs(input: Readonly<{
  readGroupTail?: (request: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
  groupRoomId?: string
  /** 回填：只写一次；写失败只记日志，不卡这一单。 */
  backfillRoomId: (roomId: string) => void
}>): Readonly<{ readGroupTail?: (request: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>; groupRoomId?: string; onGroupRoomId: (roomId: string) => void }> {
  return Object.freeze({
    ...(input.readGroupTail === undefined ? {} : { readGroupTail: input.readGroupTail }),
    ...(input.groupRoomId === undefined ? {} : { groupRoomId: input.groupRoomId }),
    onGroupRoomId: (roomId: string) => { input.backfillRoomId(roomId) }
  })
}
