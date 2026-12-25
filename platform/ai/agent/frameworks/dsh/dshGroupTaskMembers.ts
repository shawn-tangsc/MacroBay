/**
 * 群任务运行时的成员与行解析（2026-12-13 从 `dshGroupTaskRuntime.ts` 抽出来）。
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
import type { HostRoomClient } from './dshHostRooms.ts'
import type { GroupTaskMember, GroupTaskWorkflow } from './dshGroupTaskRuntime.ts'
import { stepSpecsOf } from './dshGroupTaskSteps.ts'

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
 * 成员 id 补齐（2026-12-14 真机两次教训）：
 *
 * 业务给的可能是**产品内部 agentId**（`publish-writer-*` 这种写法），而宿主 `createRoom` 只认**它自己的 bot id**，
 * 两边不是一套——04:08 真机就是这么被拒的：「A group chat needs at least two Bots」。显示名又会因改名而漂。
 * 所以按顺序解析，**上送的一律是宿主 id**：① 宿主 id 命中 ② 显示名命中 ③ 宿主没给 bots 列表时有 id 就照送
 * ④ 都不中才报「成员不在宿主里：<名字>」，不去建群。
 */
export async function resolveMemberIds(
  rooms: HostRoomClient,
  members: readonly GroupTaskMember[]
): Promise<{ ok: true; members: readonly GroupTaskMember[] } | { ok: false; detail: string }> {
  const state = await rooms.readState()
  if (!state.ok) return { ok: false, detail: `成员读不到：${state.reason}` }
  const bots = (state.value as { bots?: unknown } | null)?.bots
  if (!Array.isArray(bots)) {
    return members.every((member) => member.id.trim() !== '')
      ? { ok: true, members }
      : { ok: false, detail: '成员读不到（宿主 state 里没有 bots）' }
  }
  /** 宿主自己的 id 表：① 按 id 命中（同一套 id，最稳）② 按显示名命中（宿主换了一套 id）。 */
  const hostIds = new Set<string>()
  const byName = new Map<string, string>()
  for (const entry of bots) {
    const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (id === '') continue
    hostIds.add(id)
    if (name !== '') byName.set(name, id)
  }
  const resolved: GroupTaskMember[] = []
  for (const member of members) {
    const ownId = member.id.trim()
    // 产品内部 agentId（publish-writer-* 这种写法）只用来匹配，**上送的一律是宿主 id**（2026-12-14 真机）。
    const hostId = (ownId !== '' && hostIds.has(ownId) ? ownId : undefined) ?? byName.get(member.name)
    if (hostId !== undefined) { resolved.push({ id: hostId, name: member.name }); continue }
    // 宿主没有 bots 列表时无从匹配：有 id 就按老行为照送，没 id 才算缺。
    if (hostIds.size === 0 && ownId !== '') { resolved.push(member); continue }
    return { ok: false, detail: `成员不在宿主里：${member.name}` }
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

/**
 * 进度行的**日志字段与去重键**（2026-12-14 真机：这一行在去重前逐轮打，DEFAULT_POLL_MS=1500
 * 把同一批行每 1.5 秒重打一遍，日志被回声灌满、真因被盖住）。去重键＝发言人｜时刻｜正文。
 */
/**
 * 认发言人：只用宿主真有的两种字段——`botId` 精确比成员 id，回落 `name`
 * （宿主行没有 `who`）。成员表由调用方给，这里不持有状态。
 */
export const speakerOfRow = (row: unknown, memberNameById: ReadonlyMap<string, string>): string => {
  const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
  const botId = typeof record.botId === 'string' ? record.botId.trim() : ''
  const byId = botId === '' ? undefined : memberNameById.get(botId)
  if (byId !== undefined) return byId
  return typeof record.name === 'string' ? record.name.trim() : ''
}

export const progressRowLogOf = (
  row: unknown,
  speaker: string
): Readonly<{ key: string; fields: Record<string, unknown> }> => {
  const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
  const fieldOf = (key: string): string | null => (typeof record[key] === 'string' ? String(record[key]) : null)
  const text = textOf(row)
  const time = typeof record.time === 'string' ? record.time : ''
  return { key: `${speaker}|${time}|${text}`, fields: { botId: fieldOf('botId'), name: fieldOf('name'), kind: fieldOf('kind'), text } }
}

/** 这一单**后加进群**的人（建群只拉两只，初判后由小道童一卦拉写手进来）：启动校验放过他们。 */
export const isLateJoiner = (workflow: Readonly<{ lateJoiners?: readonly string[] }>, name: string): boolean =>
  (workflow.lateJoiners ?? []).includes(name)

/**
 * R3a（2026-12-26）：建群时就把 `lateJoiners` 解析成宿主 id 一起拉进去，
 * 不再先只拉两只再让蛇通知小道童加人；解析不到按既有失败路径报出，不静默缺人。
 */
export async function resolveLateJoinerMembers(
  rooms: HostRoomClient,
  workflow: Readonly<{ lateJoiners?: readonly string[] }>
): Promise<{ ok: true; members: readonly GroupTaskMember[] } | { ok: false; detail: string }> {
  const names = workflow.lateJoiners ?? []
  if (names.length === 0) return { ok: true, members: [] }
  const resolved = await resolveMemberIds(rooms, names.map((name) => ({ id: '', name })))
  return resolved.ok ? resolved : { ok: false, detail: `后加成员解析失败：${resolved.detail}` }
}

/** 步骤里的人算不算「在成员表里」：**id 或名字命中其一即算**，后加进群的人一律放过。 */
export const stepActorKnown = (
  workflow: Readonly<{ lateJoiners?: readonly string[] }>,
  members: readonly GroupTaskMember[],
  actor: Readonly<{ id: string; name: string }>
): boolean => isLateJoiner(workflow, actor.name)
  || members.some((member) => (actor.id !== '' && member.id === actor.id) || member.name === actor.name)
