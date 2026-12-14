/**
 * 「按角色名给某只既有 bot 会话发一条 chat 消息」的最小薄封装（Chief 2026-12-15 批 C1）。
 *
 * 用途只有一条：**审过改版后唤醒祖师爷**，让它自己调 `publish_revision` 把改后稿发到频道。
 * 平台不代它发频道：这里只负责把「哪一单、改版 · 第 N 版、改后标题与正文全文、请调哪个工具」
 * 送到它的会话里；发不发、什么时候发，由它那一轮决定。
 *
 * 为什么走 DSH 自己的 bot 存档与 send：不硬编码 session id、不另造一套请求；
 * 找不到 bot、DSH 没就绪、send 失败都**具名返回**，不抛、不假装叫醒。
 */
import { getPlatformFetch } from '../../../network/platformFetch'
import { dshProcessAccess, ensureDshReady } from '../dsh/dshProcessAccess'
import { createDshBotPost } from './bypassEmbedDsBotPost'
import { findBypassBotIdByName } from './bypassEmbedFreshPartStart'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'

export type WakeBotOutcome =
  | Readonly<{ ok: true; botId: string }>
  | Readonly<{ ok: false; code: string; detail?: string }>

export async function wakeBypassBotByName(input: Readonly<{
  botName: string
  text: string
  /** 幂等键：同一版重放不重复叫醒。 */
  idempotencyKey: string
}>): Promise<WakeBotOutcome> {
  const home = dshProcessAccess()?.dshHome
  const botId = findBypassBotIdByName(input.botName)
    ?? (home === undefined ? undefined : readBotsForRoster(home).find((bot) => bot.name === input.botName)?.id)
  if (botId === undefined) return { ok: false, code: 'bot-not-found' }
  const url = await ensureDshReady()
  if (url === undefined) return { ok: false, code: 'dsh-unavailable' }
  const poster = await createDshBotPost({ url, fetchImpl: getPlatformFetch() })
  if (!poster.ok) return { ok: false, code: poster.kind, detail: poster.detail }
  const response = await poster.post('send', { sessionId: botId, text: input.text, requestId: input.idempotencyKey })
  if (response === null) return { ok: false, code: 'send-unreachable' }
  if (!response.ok) return { ok: false, code: `send-http-${String(response.status)}` }
  return { ok: true, botId }
}
