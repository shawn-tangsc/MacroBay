import type { GroupRoomRef, GroupTailResult } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupRead'

import { groupTailText } from './postGroupMaterial'
import { outlineTracesOfGroupText } from './postWorkflowTracesEarly'

/**
 * 启动补写（2026-12-13）：把「群里有原文、留痕却空着」的最近几单补一次。
 *
 * 为什么放在启动：群原文只有**应用进程**读得到（`readGroupTail`）。用户在群里看得见那条审稿消息
 * （大纲／三拍／五段／轮次全在），而巳蛇和我们都被策略挡在应用之外——手动复制不是办法，
 * 让应用自己读一次才是正路。
 *
 * 三条边界：
 * 1. **只补为 null 的键**，不覆盖已有值（库里已有的更准，不能被解析结果盖掉）；
 * 2. **不阻塞启动**：调用方 `void` 它，失败只记日志；
 * 3. **解析不出就不动库**，并记 `askbot-traces-backfill-empty` 说清读过多少行——不拿正文反推、不编。
 */
type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/** 只关心这三项：它们缺一个，抽屉里「逻辑大纲」就画不出来。 */
const OUTLINE_KEYS = ['chainSteps', 'beats', 'segments'] as const

export type BackfillBoard = Readonly<{
  listPosts: (input?: Readonly<{ limit?: number }>) => readonly Readonly<{
    postId: string; groupName?: string; groupRoomId?: string; currentVersion: number
  }>[]
  getVersionTraces?: (postId: string, version?: number) => Readonly<Record<string, unknown>> | null
  setVersionTraces?: (postId: string, version: number, traces: Readonly<Record<string, unknown>>) => void
}>

export async function runPostTracesBackfill(input: Readonly<{
  board?: BackfillBoard
  readGroupTail?: (request: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
  log?: LogFn
  /** 最近几单（默认 3）。 */
  limit?: number
}>): Promise<void> {
  const board = input.board
  if (board === undefined || input.readGroupTail === undefined) return
  const posts = board.listPosts({ limit: input.limit ?? 3 })
  for (const post of posts) {
    // 群可读才谈得上补：id 优先，其次按群名（重名由读口自己报 room-ambiguous，不猜）。
    const ref: GroupRoomRef | undefined = post.groupRoomId === undefined
      ? (post.groupName === undefined ? undefined : { name: post.groupName })
      : { roomId: post.groupRoomId, ...(post.groupName === undefined ? {} : { name: post.groupName }) }
    if (ref === undefined) continue
    const version = post.currentVersion ?? 1
    const traces = board.getVersionTraces?.(post.postId, version) ?? null
    // 三项都已有值 → 不读群、不写库（幂等的第一道闸，省掉无谓的读）。
    const missing = OUTLINE_KEYS.filter((key) => traces?.[key] === null || traces?.[key] === undefined)
    if (missing.length === 0) continue

    let result: GroupTailResult
    try {
      result = await input.readGroupTail({ ref, limit: 50 })
    } catch (error) {
      input.log?.('warn', 'askbot-traces-backfill-read-failed', {
        requestKey: post.postId, message: error instanceof Error ? error.message : String(error)
      })
      continue
    }
    if (!result.ok) {
      input.log?.('warn', 'askbot-traces-backfill-read-failed', { requestKey: post.postId, kind: result.kind })
      continue
    }
    const parsed = outlineTracesOfGroupText(groupTailText(result))
    // 补的键只许是「大纲那三项」以及它们同一份回执里的段名／轮次——**且库里必须本来是空的**，
    // 已有值（哪怕来自 attempts 推算的轮次）一个都不覆盖。
    const allowed = new Set<string>([...OUTLINE_KEYS, 'segmentNames', 'reviewRounds'])
    const fillable = Object.entries(parsed).filter(([key]) => allowed.has(key) && (traces?.[key] === null || traces?.[key] === undefined))
    if (fillable.length === 0) {
      input.log?.('info', 'askbot-traces-backfill-empty', {
        requestKey: post.postId, lines: result.lines.length, missing: missing.join('、'),
        reason: Object.keys(parsed).length === 0 ? 'parse-empty' : 'no-overlap'
      })
      continue
    }
    board.setVersionTraces?.(post.postId, version, Object.fromEntries(fillable))
    input.log?.('info', 'askbot-traces-backfilled', {
      requestKey: post.postId, keys: fillable.map(([key]) => key).join('、'), lines: result.lines.length
    })
  }
}
