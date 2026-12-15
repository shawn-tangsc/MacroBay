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
import { dshProcessAccess, ensureDshReady } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'
import { createDshBotPost } from './bypassEmbedDsBotPost'
import { findBypassBotIdByName } from './bypassEmbedFreshPartStart'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'

export type WakeBotOutcome =
  | Readonly<{ ok: true; botId: string; attempts: number }>
  | Readonly<{ ok: false; code: string; detail?: string; attempts: number }>

/**
 * 退避重试（2026-12-15 真机）：续单那一次叫醒撞上宿主 `bot/unavailable`（「The message could not be
 * confirmed saved to disk. Retry with the same requestId.」），旧实现一次失败就哑掉——改版无声消失。
 * 现在同一个 requestId 连试几次；宿主那边按 requestId 幂等，重试不会叫醒两遍。
 */
const RETRY_DELAYS_MS = Object.freeze([400, 1_200, 3_000])

/** 可重试的失败：DSH 刚起/握手没通/宿主说「没确认落盘，用同一个 requestId 重试」。 */
function transientWakeCode(code: string): boolean {
  if (code === 'bot-not-found') return false
  return code === 'dsh-unavailable' || code === 'send-unreachable' ||
    code === 'auth-rejected' || code === 'route-unreachable' || code.startsWith('send-http-')
}

/** 用例注入口（生产不传，走真实 DSH 与宿主）。 */
export type WakeBotDeps = Readonly<{
  findBotId?: (botName: string) => string | undefined
  readyUrl?: () => Promise<string | undefined>
  posterOf?: (url: string) => ReturnType<typeof createDshBotPost>
  sleep?: (ms: number) => Promise<void>
  /** 重试间隔（用例传空数组＝不睡）。 */
  retryDelaysMs?: readonly number[]
}>

export async function wakeBypassBotByName(
  input: Readonly<{
    botName: string
    text: string
    /** 幂等键：同一版重放不重复叫醒；重试用**同一个**。 */
    idempotencyKey: string
  }>,
  deps: WakeBotDeps = {}
): Promise<WakeBotOutcome> {
  const delays = deps.retryDelaysMs ?? RETRY_DELAYS_MS
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const findBotId = deps.findBotId ?? ((botName: string): string | undefined => {
    const home = dshProcessAccess()?.dshHome
    return findBypassBotIdByName(botName)
      ?? (home === undefined ? undefined : readBotsForRoster(home).find((bot) => bot.name === botName)?.id)
  })
  const readyUrl = deps.readyUrl ?? ensureDshReady
  const posterOf = deps.posterOf ?? ((url: string) => createDshBotPost({ url, fetchImpl: getPlatformFetch() }))
  const attemptOnce = async (): Promise<WakeBotOutcome> => {
    const botId = findBotId(input.botName)
    if (botId === undefined) return { ok: false, code: 'bot-not-found', attempts: 0 }
    const url = await readyUrl()
    if (url === undefined) return { ok: false, code: 'dsh-unavailable', attempts: 0 }
    const poster = await posterOf(url)
    if (!poster.ok) return { ok: false, code: poster.kind, detail: poster.detail, attempts: 0 }
    const response = await poster.post('send', { sessionId: botId, text: input.text, requestId: input.idempotencyKey })
    if (response === null) return { ok: false, code: 'send-unreachable', attempts: 0 }
    if (!response.ok) return { ok: false, code: `send-http-${String(response.status)}`, attempts: 0 }
    return { ok: true, botId, attempts: 0 }
  }
  for (let attempt = 0; ; attempt += 1) {
    const outcome = await attemptOnce()
    const attempts = attempt + 1
    if (outcome.ok) return { ...outcome, attempts }
    if (!transientWakeCode(outcome.code) || attempt >= delays.length) return { ...outcome, attempts }
    await sleep(delays[attempt] ?? 0)
  }
}
