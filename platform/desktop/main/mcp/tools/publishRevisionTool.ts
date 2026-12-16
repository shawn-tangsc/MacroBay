/**
 * Owner: platform/desktop/main/composition。
 *
 * `publish_revision`：**祖师爷**把审过的改版发回频道（用户 2026-12-15 拍 C：
 * 「结果反馈给祖师爷，让祖师爷发到频道里」）。
 *
 * ## 只做一件事
 *
 * ```
 * workKey → 读这一单待发的改版（标题/正文/版本/频道 conversationKey）
 *         → 拼「改版 · 第 N 版／标题／空行／正文」
 *         → 走频道迟到回复口投出（署名是该频道那只 bot，也就是祖师爷自己）
 *         → 把投递结果写回记录 payload.delivery
 * ```
 *
 * ## 四条边界
 *
 * ```
 * ① 不主动发：只在被唤醒后由祖师爷调用时发；不轮询、不自己找单号。
 * ② 不猜：没给 workKey → 「给我单号」；记录里没有 reviseChannel → 如实回「这一单没记频道，不能发」。
 * ③ 不重复：同一版 sourceId 带版本号，投递层幂等；记录里 delivery=sent 的直接回已发过。
 * ④ 不新开：只写这一条记录，不新开单/群；普通生成那条路一行不改。
 */
import type { McpServerTool } from '../../../../mcp/server'
import {
  postRevisionDraftOf,
  recordPostRevisionDelivery,
  sendRevisionToChannel
} from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'

export const PUBLISH_REVISION_NO_ORDER = '给我单号（这一单的 requestKey / workKey）：我不自己找最近一单。'
export const PUBLISH_REVISION_NOT_FOUND = '查不到这一单的改版：记录里没有过审后的第 N 版。'
export const PUBLISH_REVISION_NO_CHANNEL = '这一单没记频道（reviseChannel 缺失），不能发：这一版发不到读者那儿，如实回你。'
export const PUBLISH_REVISION_NOT_WIRED = '频道投递口没接线，这一版没发出去（不假装发过）。'
export const PUBLISH_REVISION_ALREADY = '这一版已经发过了，不重复发（频道里只该有一条改版）。'
export const PUBLISH_REVISION_FAILED = '频道投递失败，没发出去：'

/** 改版正文的形状：首行「改版 · 第 N 版」、第二行改后标题、空行、改后正文。 */
export function revisionTextOf(input: Readonly<{ version: number; title: string; body: string }>): string {
  return `改版 · 第 ${String(input.version)} 版\n${input.title.trim()}\n\n${input.body.trim()}`
}

export type PublishRevisionToolDeps = Readonly<{
  draftOf?: typeof postRevisionDraftOf
  send?: typeof sendRevisionToChannel
  recordDelivery?: typeof recordPostRevisionDelivery
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

export function createPublishRevisionTool(deps: PublishRevisionToolDeps = {}): McpServerTool {
  const draftOf = deps.draftOf ?? postRevisionDraftOf
  const send = deps.send ?? sendRevisionToChannel
  const recordDelivery = deps.recordDelivery ?? recordPostRevisionDelivery
  const reply = (text: string, structured: Record<string, unknown>, isError = false) => ({
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text' as const, text }],
    structuredContent: structured
  })
  return {
    name: 'publish_revision',
    description:
      '把**已经审过**的改版发到读者频道（续单改稿用）。平台唤醒你、把单号与改后全文交给你之后调它；'
      + '不主动轮询、不自己挑单。workKey 必填（平台唤醒消息里有）；同一版重复调用不会重复发；'
      + '记录里没记频道就如实回缺，不猜。',
    inputSchema: {
      type: 'object',
      properties: {
        workKey: { type: 'string', description: '这一单的完整单号（平台唤醒消息里给的 requestKey / workKey）' }
      },
      required: ['workKey'],
      additionalProperties: false
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { workKey?: unknown }
      const workKey = typeof input.workKey === 'string' ? input.workKey.trim() : ''
      if (workKey === '') return reply(PUBLISH_REVISION_NO_ORDER, { ok: false, reason: 'no-order' }, true)
      const draft = draftOf(workKey)
      if (draft === undefined) return reply(PUBLISH_REVISION_NOT_FOUND, { ok: false, reason: 'not-found' }, true)
      if (draft.delivered) {
        // 判「已发」也要留痕（2026-12-15 06:40 真机：这一支直接返回、日志里什么都没留下，查不出为什么没发）。
        deps.log?.('publish-revision-already', { workKey, version: draft.version })
        return reply(PUBLISH_REVISION_ALREADY, { ok: true, duplicate: true, version: draft.version })
      }
      if (draft.conversationKey === undefined || draft.conversationKey.trim() === '') {
        return reply(PUBLISH_REVISION_NO_CHANNEL, { ok: false, reason: 'no-channel' }, true)
      }
      const sender = send
      if (sender === undefined) return reply(PUBLISH_REVISION_NOT_WIRED, { ok: false, reason: 'not-wired' }, true)
      const text = revisionTextOf({ version: draft.version, title: draft.title, body: draft.body })
      const outcome = await sender({ conversationKey: draft.conversationKey, text, sourceId: `revision:${workKey}:v${String(draft.version)}` })
      if (outcome === undefined) return reply(PUBLISH_REVISION_NOT_WIRED, { ok: false, reason: 'not-wired' }, true)
      if (outcome.state === 'skipped' || outcome.state === 'failed') {
        // 没发出去不许记成 sent：如实回、留原因。
        recordDelivery(workKey, 'failed', outcome.reason ?? outcome.state)
        deps.log?.('publish-revision-failed', { workKey, version: draft.version, reason: outcome.reason ?? outcome.state })
        return reply(`${PUBLISH_REVISION_FAILED}${outcome.reason ?? outcome.state}`, { ok: false, reason: outcome.reason ?? outcome.state }, true)
      }
      // 迟到回复口只回「投出去了/结果未知」：unconfirmed 不谎称 sent（与四值口径一致）。
      const state = outcome.state === 'delivered' ? 'sent' : 'unconfirmed'
      recordDelivery(workKey, state, outcome.state)
      deps.log?.('publish-revision-sent', { workKey, version: draft.version, state })
      return reply(
        `已交给频道投递（${state}）。改版正文：\n${text}`,
        { ok: true, version: draft.version, state }
      )
    }
  }
}
