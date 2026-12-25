/**
 * 收口前的回读重放（2026-12-13 用户：证据本来就在群里，只是当场没认出来）。
 *
 * 从运行时主文件抽出来的原因：主文件贴在 500 行门禁上，而这里只是「宿主行 → 时间线 → 重放」。
 * 重放的规则仍只有一处：`replaySlotsOf`（与现场轮询共用 `stepIndexFor` / `advanceOf`）。
 *
 * 注意：重放**不参与收口判定**——判定仍按轮询里的推进结果；这里只负责把群里的真消息补进记录。
 */
import type { HostRoomClient } from './dshHostRooms.ts'
import { isRealMessage, textOf } from './dshGroupTaskMembers.ts'
import type { GroupTaskStep, GroupTaskStepSpec } from './dshGroupTaskRuntime.ts'
import { advanceOf, stepIndexFor, stepNameOf, stepOfRow } from './dshGroupTaskSteps.ts'

export async function replayStepsOf(input: Readonly<{
  rooms: Pick<HostRoomClient, 'progress'>
  roomId: string
  /** 已解析真名的步骤表（占位写手要先换成真名，否则重放认不出那一棒）。 */
  specs: readonly GroupTaskStepSpec[]
  started: number
  /** 认人规则由运行时给（botId 优先、名字回落），这里不重复实现第二套。 */
  speakerOf: (row: unknown) => string
  /** 认步规则同理（首行标记优先、缺失回落 actor 顺序）：回读与现场必须同一套，否则会补出错位步。 */
  markerStepOf?: (data: string) => string | undefined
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
  // 回读与现场共用同一套认步：先认首行标记，缺失才回落 actor 顺序（2026-12-14 真机：回读会把
  // 「选观点」补成第 0 步初判，整表又前移一次）。
  const out: (GroupTaskStep | undefined)[] = new Array<GroupTaskStep | undefined>(input.specs.length).fill(undefined)
  let replayed = 0
  let prevAt = input.started
  for (const entry of entries) {
    const marked = input.markerStepOf?.(entry.data)
    const markedIndex = marked === undefined ? -1 : input.specs.findIndex((spec) => stepNameOf(spec).startsWith(marked))
    const target = markedIndex >= 0 ? markedIndex : stepIndexFor(input.specs, replayed, entry.actor)
    if (target < 0) continue
    // §9.35：带标记的消息只归该棒执行者；回读重放同一条规则，主理人/别棒的派工话不得补进别人那一棒。
    if (markedIndex >= 0 && entry.actor !== input.specs[markedIndex]!.actor.name) continue
    out[target] = stepOfRow(input.specs, target, entry.actor, entry.data, entry.at, entry.at - prevAt)
    prevAt = entry.at
    replayed = advanceOf(input.specs, replayed, out)
  }
  return out
}
