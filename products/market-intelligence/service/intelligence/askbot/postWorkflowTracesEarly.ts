import type { GroupRoomRef, GroupTailResult } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupRead'

import { groupTailText } from './postGroupMaterial'
import { capturePostOutline, outlineQuestion, OUTLINE_TIMEOUT_MS } from './postParallelBaton'
import { parseOutline } from './postWorkflowPrompts'
import { withQuestionDeadline } from './postWorkflowTimeouts'

/**
 * 开工卡 11 项 + 大纲六行 + 三拍 + 五段：**开场刚完、派活之前**一次问清（2026-12-13 真机）。
 *
 * 这一问原来挂在「取稿之后／发布之前」：那时巳蛇正在审稿、改稿、发布，问它只会排队——
 * 实测 `traces-ask ms=240007 chars=0`（等于两次 120 秒），11 项与大纲三键全空。
 * 开工卡本来就该在开工前交、大纲该在动笔前定，所以挪到群里刚开工、还没忙起来的时候。
 *
 * **只问一次**（120 秒）；拿不到就返回 undefined，调用方照旧记 `traces-empty` 与原因——
 * 不循环、不拿别的东西凑。抽成独立模块只为 `postWorkflow` 的体积（那文件顶在门禁上）。
 */
export async function captureTracesEarly(input: Readonly<{
  requestKey: string
  askWithStatus: (question: string) => Promise<{ status: string; text: string }>
  timeline: readonly Readonly<{ at: number; step: string; ms?: number; outcome: string; who?: string }>[]
  members: readonly string[]
  log: (event: string, fields: Record<string, unknown>) => void
}>): Promise<Record<string, unknown> | undefined> {
  let captured: Record<string, unknown> | undefined
  await capturePostOutline({
    requestKey: input.requestKey,
    askOutline: async () => {
      const raced = await withQuestionDeadline(input.askWithStatus(outlineQuestion()), OUTLINE_TIMEOUT_MS)
      return raced.ok && raced.value.status === 'ok' ? raced.value.text : undefined
    },
    askTarget: '巳蛇 · 新闻编辑部',
    board: { setVersionTraces: (_postId: string, _version: number, traces: Record<string, unknown>) => { captured = traces } },
    timeline: input.timeline,
    members: input.members,
    log: input.log
  })
  return captured
}

/**
 * 群原文里的那份大纲（2026-12-13 用户指出：群里那条审稿消息的大纲是**全的**，我们却记成空）。
 *
 * 抓的源以前只有群里的**摘要行**（50 字），整条消息在群原文里——所以这里从原文里解析，
 * 摘要只作补充。只返回**真解析出来**的键：解析不出的不写，免得用 null 把已有值盖掉。
 */
export function outlineTracesOfGroupText(text: string): Record<string, unknown> {
  const outline = parseOutline(text)
  return {
    ...(outline.chainSteps === null ? {} : { chainSteps: outline.chainSteps }),
    ...(outline.beats === null ? {} : { beats: outline.beats }),
    ...(outline.segments === null ? {} : { segments: outline.segments }),
    ...(outline.segmentNames == null ? {} : { segmentNames: outline.segmentNames }),
    ...(outline.round == null ? {} : { reviewRounds: outline.round })
  }
}

/** 读一次群原文，把解析得出来的大纲三项补进这一版（读不到就什么都不做，不留假值）。 */
export async function supplementOutlineFromGroup(input: Readonly<{
  readGroupTail?: (request: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
  groupName: string
  groupRoomId?: string
}>): Promise<Record<string, unknown> | undefined> {
  if (input.readGroupTail === undefined || input.groupName === '') return undefined
  try {
    const result = await input.readGroupTail({ ref: { name: input.groupName, ...(input.groupRoomId === undefined ? {} : { roomId: input.groupRoomId }) }, limit: 50 })
    if (!result.ok) return undefined
    const traces = outlineTracesOfGroupText(groupTailText(result))
    return Object.keys(traces).length === 0 ? undefined : traces
  } catch {
    return undefined
  }
}

/** 读群原文 → 解析那份大纲 → 直接写进这一版（一次读，不提问；解析不出就不写）。 */
export async function supplementTracesIntoBoard(input: Readonly<{
  board?: Readonly<{ setVersionTraces?: (postId: string, version: number, traces: Readonly<Record<string, unknown>>) => void }>
  requestKey: string
  readGroupTail?: (request: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
  groupName: string
  groupRoomId?: string
}>): Promise<void> {
  const traces = await supplementOutlineFromGroup({
    ...(input.readGroupTail === undefined ? {} : { readGroupTail: input.readGroupTail }),
    groupName: input.groupName, ...(input.groupRoomId === undefined ? {} : { groupRoomId: input.groupRoomId })
  })
  if (traces !== undefined) input.board?.setVersionTraces?.(input.requestKey, 1, traces)
}
