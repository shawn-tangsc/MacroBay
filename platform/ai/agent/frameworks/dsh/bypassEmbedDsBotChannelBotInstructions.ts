/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 频道 bot（祖师爷）的 **instructions 刷新**（2026-12-09）。
 *
 * ## 为什么需要它
 *
 * channel-bot 原先只有「不存在就建」+ 权限档，**已存在的那只永远拿不到新规则**：
 * 规则文本改完、真机仍是旧行为（日志里只有 `channel-bot-permission-skipping`，
 * 没有 `instructions-updated`）。十二生肖走 plans 的 staleInstructions 会刷新，祖师爷漏了。
 *
 * ## 判据
 *
 * - 与现有内容**逐字不同**才 `update-bot`；相同则一条请求都不发（幂等，记 skipping）。
 * - 失败要具名：请求没发出去 / 状态码 / 服务端拒绝三支各留一条 `channel-bot-failed` 带原文。
 * - 鉴权失败（401/403）交回调用方整体停手——后面全都发不出去。
 *
 * 从 `bypassEmbedDsBotRosterRun.ts` 拆出来：那个文件到 500 行门禁上限了。
 */

import type { RosterFailureKind } from './bypassEmbedDsBotRoster.ts'

export type ChannelBotInstructionsResult =
  | { kind: 'updated' }
  | { kind: 'skipped' }
  | { kind: 'failed'; detail: string }
  | { kind: 'auth-rejected'; detail: string }

export async function refreshChannelBotInstructions(input: {
  botId: string
  /** 现有 instructions（新建出来的那只直接算「已是最新」）。 */
  current: string
  next: string
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  log?: (event: string, fields?: Record<string, unknown>) => void
  addPartial?: (entry: { id: string; kind: RosterFailureKind; detail: string }) => void
}): Promise<ChannelBotInstructionsResult> {
  if (input.current === input.next) return { kind: 'skipped' }

  const fail = (detail: string): ChannelBotInstructionsResult => {
    input.addPartial?.({ id: 'channel-bot', kind: 'create-failed', detail: `instructions: ${detail}` })
    input.log?.('bypass.roster.channel-bot-failed', { stage: 'instructions', message: detail })
    return { kind: 'failed', detail }
  }

  const response = await input.post('update-bot', { id: input.botId, instructions: input.next })
  if (response === null) return fail('no response')
  if (response.status === 401 || response.status === 403) return { kind: 'auth-rejected', detail: `update-bot(instructions) ${response.status}` }
  if (response.status !== 200) {
    const text = await response.text().catch(() => '')
    return fail(`${response.status} ${text.slice(0, 300)}`.trim())
  }
  const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
  if (body.ok !== true) {
    return fail(typeof body.error?.message === 'string' ? body.error.message : 'update-bot(instructions) refused')
  }
  // 与十二生肖的 instructions-updated 同一事件名：一次 grep 就能看全。
  input.log?.('bypass.roster.instructions-updated', { id: 'channel-bot', botId: input.botId })
  return { kind: 'updated' }
}
