/**
 * 群任务运行时的成员与行解析（2026-12-13 从 `bypassEmbedGroupTaskRuntime.ts` 抽出来）。
 *
 * 抽离原因：运行时主文件已贴 500 行门禁，而这里都是**纯函数**（无状态、可用例单独测）：
 * 成员去重、按名字补齐 bot id、公告文本、宿主行取正文、判「是不是一句真话」。
 *
 * 宿主行形状（`ds-bot/src/host/groups.js:747` 的 rowOf）：
 * ```
 * 机器人行 = { botId, name, color, text, time, … }   ← 没有 who
 * 用户行   = { kind:'user', text, time }
 * 状态行   = { kind:'paused'|'missed'|'done'|…, … }
 * ```
 */
import type { HostRoomClient } from './bypassEmbedHostRooms'
import type { GroupTaskMember, GroupTaskWorkflow } from './bypassEmbedGroupTaskRuntime'
import { stepSpecsOf } from './bypassEmbedGroupTaskSteps'

/** 宿主行的正文；空正文的兜底句只用于日志，不当成「他说了话」。 */
export const NO_BODY_TEXT = '（这一条没有正文）'

export const textOf = (row: unknown): string => {
  const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  return text === '' ? NO_BODY_TEXT : text
}

export const uniqueMembers = (workflow: GroupTaskWorkflow): readonly GroupTaskMember[] => {
  const seen = new Set<string>()
  const out: GroupTaskMember[] = []
  const declared = workflow.lead === undefined ? workflow.members : [workflow.lead, ...workflow.members]
  for (const member of declared) {
    // 只给了显示名（发帖成员来自角色表、没有 bot id）也照样收：去重键退化成名字，id 稍后统一解析。
    const key = member.id === '' ? `name:${member.name}` : `id:${member.id}`
    if (member.name.trim() === '' || seen.has(key)) continue
    seen.add(key)
    out.push(member)
  }
  return out
}

/**
 * 成员 id 补齐：业务只给显示名（发帖的成员来自角色表，没有 bot id），
 * 运行时按名字去宿主 `state.bots` 里**精确**找一次；找不到就报名字，不去建群。
 */
export async function resolveMemberIds(
  rooms: HostRoomClient,
  members: readonly GroupTaskMember[]
): Promise<{ ok: true; members: readonly GroupTaskMember[] } | { ok: false; detail: string }> {
  const missing = members.filter((member) => member.id.trim() === '')
  if (missing.length === 0) return { ok: true, members }
  const state = await rooms.readState()
  if (!state.ok) return { ok: false, detail: `成员读不到：${state.reason}` }
  const bots = (state.value as { bots?: unknown } | null)?.bots
  if (!Array.isArray(bots)) return { ok: false, detail: '成员读不到（宿主 state 里没有 bots）' }
  const byName = new Map<string, string>()
  for (const entry of bots) {
    const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (id !== '' && name !== '') byName.set(name, id)
  }
  const resolved: GroupTaskMember[] = []
  for (const member of members) {
    if (member.id.trim() !== '') { resolved.push(member); continue }
    const id = byName.get(member.name)
    if (id === undefined) return { ok: false, detail: `成员不在宿主里：${member.name}` }
    resolved.push({ id, name: member.name })
  }
  return { ok: true, members: resolved }
}

/**
 * 公告：谁、第几步、交什么、怎么接力——公告只写任务卡，不写行为规矩（行为规矩在各自 instructions 里）。
 * 按**步骤**列（同一个人出现多步就列多行），读者一眼看得出顺序由步骤表定，不是谁先说话谁算。
 */
export function noticeOf(workflow: GroupTaskWorkflow, members: readonly GroupTaskMember[]): string {
  const lines = [`任务：${workflow.goal}`]
  // 交付要求：只写交什么，不写「第几棒归谁」（2026-12-14 用户定）。
  if ((workflow.deliverables ?? []).length > 0) {
    lines.push('交付要求：')
    for (const requirement of workflow.deliverables ?? []) if (requirement.trim() !== '') lines.push(`· ${requirement}`)
  }
  stepSpecsOf(workflow, members).forEach((spec, index) => {
    if (spec.deliverable.trim() === '') return
    lines.push(`· ${spec.actor.name}：交 ${spec.deliverable}`)
  })
  lines.push('接力：交完自己那一棒，@ 下一位（写全名），最后一位报整单结论。')
  return lines.join('\n')
}

/**
 * 只有**真的说了话**的一行才算一棒（2026-12-13 真机：群里每只发言后都有「开始做了」这类
 * 状态行，`who` 是成员名、`text` 为空，却被当成「这一棒交了」）。`kind` 缺席＝真消息，
 * 有 `kind`＝状态/通知行，一律不算；正文空也不算。
 */
export const isRealMessage = (row: unknown): boolean => {
  const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
  return record.kind === undefined && textOf(row) !== NO_BODY_TEXT
}
