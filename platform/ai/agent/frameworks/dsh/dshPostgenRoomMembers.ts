/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 读 ds-bot `state.json` 里某个群房间的成员会话映射（只读）：
 * 房间名 → 成员 `{ botId, name, sessionId }`。给写帖群取数闸归属用；
 * 读不到/房间不在/没会话返回空数组（调用方不猜、不拦别线）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { dshProcessAccess } from './dshProcessAccess'

export type DshRoomMemberSession = Readonly<{
  botId: string
  name: string
  sessionId: string
}>

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : undefined
}

function textOf(raw: unknown): string {
  return typeof raw === 'string' ? raw : ''
}

export function readDshRoomMemberSessions(
  roomName: string,
  options: Readonly<{ dshHome?: string }> = {}
): readonly DshRoomMemberSession[] {
  const wanted = roomName.trim()
  if (wanted === '') return []
  const home = options.dshHome ?? dshProcessAccess()?.dshHome
  if (home === undefined || home === '') return []
  let state: Record<string, unknown> | undefined
  try {
    state = recordOf(JSON.parse(readFileSync(join(home, 'bot', 'state.json'), 'utf8')))
  } catch {
    return []
  }
  const rooms = recordOf(state?.rooms)
  if (rooms === undefined) return []
  const room = Object.values(rooms).map(recordOf).find((candidate) => textOf(candidate?.name) === wanted)
  if (room === undefined) return []
  const bots = recordOf(state?.bots) ?? {}
  const sessions = recordOf(room.sessions) ?? {}
  const members = Array.isArray(room.members) ? room.members : []
  const out: DshRoomMemberSession[] = []
  for (const rawBotId of members) {
    const botId = textOf(rawBotId)
    if (botId === '') continue
    const sessionId = textOf(sessions[botId])
    if (sessionId === '') continue
    const bot = recordOf(bots[botId])
    out.push(Object.freeze({ botId, name: textOf(bot?.name), sessionId }))
  }
  return Object.freeze(out)
}
