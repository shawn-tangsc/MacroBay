import type { AskOtherResult } from '@platform/ai/agent/capabilities/askBot'
import { buildDissolveRequestGoal, GROUP_HOST_BOT, parseDissolveReply } from '@platform/ai/agent/capabilities/group'

export type PostGroupDissolveResult = Readonly<{
  result: 'dissolved' | 'not-found' | 'failed' | 'skipped'
  reason?: string
}>

/** 兜底补记没绑定到真实群时写的占位群名（不是真群，绝不拿它探群/删群）。 */
export const PLACEHOLDER_POST_GROUP_PREFIX = '小道童兜底'

export function isPlaceholderPostGroupName(groupName: string | null | undefined): boolean {
  const name = (groupName ?? '').trim()
  return name === '' || name.startsWith(PLACEHOLDER_POST_GROUP_PREFIX)
}

export type PostDissolveGroupTarget = Readonly<{
  groupName: string
  roomId?: string
  /** 只有占位名、没有真实群名时为 true。 */
  placeholder: boolean
}>

/**
 * 发送后删群的目标解析：记录（工作记录 detail_ref）里的真实群名优先，其次发帖行 group_name；
 * 占位名 / 空名不参与；只有 roomId 时可经 roomNameOf 解析真实群名。
 */
export function dissolveGroupTargetOf(input: Readonly<{
  boardGroupName?: string | null
  boardRoomId?: string | null
  workLogGroupName?: string | null
  workLogRoomId?: string | null
  roomNameOf?: (roomId: string) => string | undefined
}>): PostDissolveGroupTarget {
  const candidates = [
    { name: input.workLogGroupName, roomId: input.workLogRoomId },
    { name: input.boardGroupName, roomId: input.boardRoomId }
  ]
  for (const candidate of candidates) {
    const name = (candidate.name ?? '').trim()
    if (name !== '' && !isPlaceholderPostGroupName(name)) {
      const roomId = (candidate.roomId ?? '').trim()
      return { groupName: name, ...(roomId === '' ? {} : { roomId }), placeholder: false }
    }
  }
  for (const candidate of candidates) {
    const roomId = (candidate.roomId ?? '').trim()
    if (roomId === '' || input.roomNameOf === undefined) continue
    const name = (input.roomNameOf(roomId) ?? '').trim()
    if (name !== '' && !isPlaceholderPostGroupName(name)) {
      return { groupName: name, roomId, placeholder: false }
    }
  }
  const placeholder = candidates.some((candidate) => {
    const name = (candidate.name ?? '').trim()
    return name !== '' && isPlaceholderPostGroupName(name)
  })
  return { groupName: '', placeholder }
}

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

/**
 * §9.34 发送成功后异步删除该帖生成群（一单一群）。
 * 主 Bot 解散协议：先探群（不存在跳过），再 askOther 小道童一卦 + parseDissolveReply('DISSOLVE:')；
 * 任何失败只记日志，不改已发事实；不弹确认、不重试、不轮询。旧单/非 postgen 不猜不删。
 */
export async function runPostGroupDissolve(input: Readonly<{
  workKey: string
  groupName: string
  askOther?: (goal: { botName: string; goal: string }) => Promise<AskOtherResult>
  probeRoom?: (groupName: string) => Promise<boolean | undefined>
  log?: LogFn
}>): Promise<PostGroupDissolveResult> {
  const groupName = input.groupName.trim()
  if (!input.workKey.startsWith('postgen:') || groupName === '') {
    input.log?.('info', 'post-group-dissolve-skipped', { workKey: input.workKey, reason: 'no-group-name' })
    return { result: 'skipped', reason: 'no-group-name' }
  }
  if (isPlaceholderPostGroupName(groupName)) {
    input.log?.('info', 'post-group-dissolve-skipped', { workKey: input.workKey, reason: 'placeholder-group-name' })
    return { result: 'skipped', reason: 'placeholder-group-name' }
  }
  if (input.probeRoom !== undefined) {
    try {
      const exists = await input.probeRoom(groupName)
      if (exists === false) {
        input.log?.('info', 'post-group-dissolve', { workKey: input.workKey, groupName, result: 'not-found' })
        return { result: 'not-found' }
      }
    } catch { /* 探群失败不阻断，按主 Bot 协议再试；失败只记日志 */ }
  }
  if (input.askOther === undefined) {
    input.log?.('warn', 'post-group-dissolve-failed', { workKey: input.workKey, groupName, reason: 'ask-bot-unavailable' })
    return { result: 'failed', reason: 'ask-bot-unavailable' }
  }
  try {
    const replied = await input.askOther({ botName: GROUP_HOST_BOT, goal: buildDissolveRequestGoal(groupName) })
    if (replied.ok && replied.status === 'ok' && parseDissolveReply(replied.text)) {
      input.log?.('info', 'post-group-dissolve', { workKey: input.workKey, groupName, result: 'dissolved' })
      return { result: 'dissolved' }
    }
    const reason = replied.ok ? (replied.status === 'ok' ? 'no-dissolve-receipt' : replied.status) : replied.code
    input.log?.('warn', 'post-group-dissolve-failed', { workKey: input.workKey, groupName, reason })
    return { result: 'failed', reason }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    input.log?.('warn', 'post-group-dissolve-failed', { workKey: input.workKey, groupName, reason })
    return { result: 'failed', reason }
  }
}
