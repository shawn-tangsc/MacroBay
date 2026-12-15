/**
 * 「按名字找 bot + 给它开一段干净 part」的唯一实现。
 *
 * 两条实验共用（巳蛇：写完一单；申猴：一条新闻分析收尾）：不按 session id 硬编码，
 * 走旁路那条「握手拿票 + POST /api/bot」的唯一出口，不另造一套请求。
 */

import { getPlatformFetch } from '../../../network/platformFetch'
import { dshProcessAccess, ensureDshReady } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'
import { createDshBotPost } from './bypassEmbedDsBotPost'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'
import type { FreshPartOutcome } from './bypassEmbedFreshPartExperiment'

/** 按**名字**找 bot id（不硬编码 session id）：读的是 DSH 自己的 bot 存档。 */
export function findBypassBotIdByName(botName: string): string | undefined {
  const home = dshProcessAccess()?.dshHome
  if (home === undefined) return undefined
  return readBotsForRoster(home).find((bot) => bot.name === botName)?.id
}

/**
 * `new-part { manual: true, clean: true }`：新 sessionId、旧 part 留档、不删任何东西。
 * 走的是旁路那条「握手拿票据 + POST /api/bot」的唯一实现，不另造一套。
 */
export async function startFreshPartViaBypass(botId: string): Promise<FreshPartOutcome> {
  const url = await ensureDshReady()
  if (url === undefined) return { ok: false, code: 'dsh-unavailable' }
  const poster = await createDshBotPost({ url, fetchImpl: getPlatformFetch() })
  if (!poster.ok) return { ok: false, code: poster.kind, detail: poster.detail }
  const response = await poster.post('new-part', { botId, manual: true, clean: true })
  if (response === null) return { ok: false, code: 'new-part-unreachable' }
  if (!response.ok) return { ok: false, code: `new-part-http-${response.status}` }
  const body = (await response.json().catch(() => null)) as { sessionId?: unknown } | null
  const sessionId = body?.sessionId
  return typeof sessionId === 'string' && sessionId !== ''
    ? { ok: true, sessionId }
    : { ok: false, code: 'new-part-invalid' }
}
