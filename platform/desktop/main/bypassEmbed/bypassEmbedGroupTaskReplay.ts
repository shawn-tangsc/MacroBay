/**
 * 收口前的回读重放（2026-12-13 用户：证据本来就在群里，只是当场没认出来）。
 *
 * 从运行时主文件抽出来的原因：主文件贴在 500 行门禁上，而这里只是「宿主行 → 时间线 → 重放」。
 * 重放的规则仍只有一处：`replaySlotsOf`（与现场轮询共用 `stepIndexFor` / `advanceOf`）。
 *
 * 注意：重放**不参与收口判定**——判定仍按轮询里的推进结果；这里只负责把群里的真消息补进记录。
 */
import type { HostRoomClient } from './bypassEmbedHostRooms'
import { isRealMessage, textOf } from './bypassEmbedGroupTaskMembers'
import type { GroupTaskStep, GroupTaskStepSpec } from './bypassEmbedGroupTaskRuntime'
import { replaySlotsOf } from './bypassEmbedGroupTaskSteps'

export async function replayStepsOf(input: Readonly<{
  rooms: Pick<HostRoomClient, 'progress'>
  roomId: string
  /** 已解析真名的步骤表（占位写手要先换成真名，否则重放认不出那一棒）。 */
  specs: readonly GroupTaskStepSpec[]
  started: number
  /** 认人规则由运行时给（botId 优先、名字回落），这里不重复实现第二套。 */
  speakerOf: (row: unknown) => string
}>): Promise<readonly (GroupTaskStep | undefined)[] | null> {
  const progress = await input.rooms.progress(input.roomId)
  if (!progress.ok) return null
  const entries: Array<{ actor: string; data: string; at: number }> = []
  let lastAt = input.started
  for (const row of progress.value.flatMap((entry) => entry.replies)) {
    if (!isRealMessage(row)) continue
    const speaker = input.speakerOf(row)
    if (speaker === '') continue
    const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
    const parsed = typeof record.time === 'string' ? Date.parse(record.time) : Number.NaN
    lastAt = Number.isFinite(parsed) ? parsed : lastAt + 1
    entries.push({ actor: speaker, data: textOf(row), at: lastAt })
  }
  entries.sort((left, right) => left.at - right.at)
  return replaySlotsOf(input.specs, entries, input.started)
}
