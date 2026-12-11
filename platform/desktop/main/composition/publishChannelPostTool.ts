import { randomBytes } from 'node:crypto'

import type { McpServerTool } from '../../../mcp/server'

/**
 * 巳蛇自己发帖：平台 MCP 工具 `publish_channel_post`（2026-12-12「谁写谁发、谁发谁记账」）。
 *
 * 产品工具面只映射只读工具、非只读一律要审批；内嵌 bot 共用一份 MCP 与一个口令、`call(input)` 没有
 * 调用者身份——「只开给巳蛇」在可见性上做不到。权限因此靠**一次性派活凭据**：工作流开单拿一把，
 * 只写进群开场；工具校验凭据＋单在待发＋没发过。凭据与正文都不进日志。
 */
export const PUBLISH_ORDER_TTL_MS = 30 * 60 * 1000

export type PublishDeliveryState = 'sent' | 'failed' | 'no-channel' | 'unconfirmed'

export type PublishOrderRecord = Readonly<{
  requestKey: string
  body: string
  status: PublishDeliveryState
  at: number
}>

let ports: Readonly<{
  deliver: (input: Readonly<{ requestKey: string; body: string }>) =>
    Promise<Readonly<{ status: PublishDeliveryState; at: number }>>
  log?: (event: string, fields: Record<string, unknown>) => void
}> | null = null
let recordHook: ((record: PublishOrderRecord) => void) | null = null
const orders = new Map<string, { pass: string; createdAt: number; state: 'open' | 'published' }>()
const results = new Map<string, PublishOrderRecord>()

export function setPublishChannelPostPorts(next: typeof ports): void { ports = next }

/** 短号 → 完整 requestKey（只在本进程内：开场生成短号时登记，工具调用时反查）。 */
const shortAliases = new Map<string, string>()

/** 登记一条短号别名：同一短号永远指向同一单（重放不覆盖成别的单）。 */
export function registerShortOrderAlias(short: string, requestKey: string): void {
  const key = short.startsWith('#') ? short : `#${short}`
  if (!shortAliases.has(key)) shortAliases.set(key, requestKey)
}

/** 工具入口用：给短号或完整号，返回完整 requestKey；认不出就 undefined。 */
export function resolveOrderId(value: string): string | undefined {
  const trimmed = value.trim()
  if (/^#[0-9A-Z]{4}$/u.test(trimmed)) return shortAliases.get(trimmed)
  return trimmed === '' ? undefined : trimmed
}

/** 投递口的唯一实现：所有已启用通道各发一次；四值按「任何一条送到即 sent」聚合。 */
export function createPublishChannelPorts(input: Readonly<{
  channels: { list: () => readonly Readonly<{ id: string; agentId: string; requestedEnabled: boolean }>[] }
  delivery: { deliverToEnabledTargets: (request: Readonly<{
    channelId: string; agentId: string; source: 'agent-notify'; sourceId: string; text: string
  }>) => Promise<readonly Readonly<{ status: string }>[]> }
  log?: (event: string, fields: Record<string, unknown>) => void
}>): NonNullable<typeof ports> {
  return {
    deliver: async ({ requestKey, body }) => {
      const enabled = input.channels.list().filter((channel) => channel.requestedEnabled)
      if (enabled.length === 0) return { status: 'no-channel' as const, at: Date.now() }
      const outcomes: string[] = []
      for (const channel of enabled) {
        const results = await input.delivery.deliverToEnabledTargets({
          channelId: channel.id, agentId: channel.agentId,
          source: 'agent-notify', sourceId: `post:${requestKey}:v1`, text: body
        })
        for (const result of results) outcomes.push(result.status)
      }
      if (outcomes.includes('delivered')) return { status: 'sent' as const, at: Date.now() }
      if (outcomes.includes('unknown-after-send')) return { status: 'unconfirmed' as const, at: Date.now() }
      if (outcomes.every((status) => status === 'skipped')) return { status: 'no-channel' as const, at: Date.now() }
      return { status: 'failed' as const, at: Date.now() }
    },
    ...(input.log === undefined ? {} : { log: input.log })
  }
}
export function setPublishChannelPostRecordHook(next: ((record: PublishOrderRecord) => void) | null): void { recordHook = next }

/** 工作流建群时开单：同一单重复开单沿用旧凭据。 */
export function openPublishOrder(requestKey: string, now: number = Date.now()): Readonly<{ orderPass: string }> {
  const existing = orders.get(requestKey)
  if (existing !== undefined && existing.state === 'open' && now - existing.createdAt <= PUBLISH_ORDER_TTL_MS) {
    return { orderPass: existing.pass }
  }
  const pass = randomBytes(16).toString('hex')
  orders.set(requestKey, { pass, createdAt: now, state: 'open' })
  return { orderPass: pass }
}

/** 收尾：没等到「已发出」就作废凭据。 */
export function revokePublishOrder(requestKey: string): void {
  if (orders.get(requestKey)?.state !== 'published') orders.delete(requestKey)
}

export function publishedResultOf(requestKey: string): PublishOrderRecord | undefined {
  return results.get(requestKey)
}

export function createPublishChannelPostTool(): McpServerTool {
  return {
    name: 'publish_channel_post',
    description: '把这一单的定稿正文原样发到读者已启用的频道。必须带开场里给的一次性 orderPass；'
      + '没带、带错、过期、这单已经发过，一律拒。返回 status（sent/failed/no-channel/unconfirmed）与时刻。',
    inputSchema: {
      type: 'object',
      properties: {
        requestKey: { type: 'string', description: '这一单的单号' },
        orderPass: { type: 'string', description: '开场里给的一次性凭据' },
        title: { type: 'string', description: '帖子标题（原样）' },
        body: { type: 'string', description: '帖子正文（原样；只发这一段）' }
      },
      required: ['requestKey', 'orderPass', 'body'],
      additionalProperties: false
    },
    async call(input: unknown) {
      const fail = (code: string) => ({ content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, code }) }] })
      if (input === null || typeof input !== 'object') return fail('invalid-input')
      const value = input as Record<string, unknown>
      const rawOrderId = typeof value.requestKey === 'string' ? value.requestKey.trim() : ''
      // 群里给人看的是 4 位短号，机器要的是完整 requestKey：这里反查，语义不变（幂等仍按完整号）。
      const requestKey = rawOrderId === '' ? '' : (resolveOrderId(rawOrderId) ?? '')
      const pass = typeof value.orderPass === 'string' ? value.orderPass.trim() : ''
      const body = typeof value.body === 'string' ? value.body.trim() : ''
      // 单号缺了要单独说清（真机：群里没把单号传过去，巳蛇拿素材时刻乱猜，连撞三次 no-order）。
      if (requestKey === '') return /[|[#]/u.test(rawOrderId) ? fail('unknown-short-id') : fail('missing-request-key')
      if (pass === '' || body === '') return fail('invalid-input')
      const current = ports
      if (current === null) return fail('not-configured')
      const order = orders.get(requestKey)
      // 凭据后置：审稿没过就不会开单，这里直接拒（不是「令牌错了」）。
      if (order === undefined) return fail('no-order')
      if (order.pass !== pass) return fail('bad-order')
      if (order.state === 'published') return fail('already-published')
      if (Date.now() - order.createdAt > PUBLISH_ORDER_TTL_MS) { orders.delete(requestKey); return fail('order-expired') }
      order.state = 'published'
      try {
        const outcome = await current.deliver({ requestKey, body })
        const ok = outcome.status === 'sent' || outcome.status === 'unconfirmed'
        if (ok) {
          const record: PublishOrderRecord = Object.freeze({ requestKey, body, status: outcome.status, at: outcome.at })
          results.set(requestKey, record)
          try { recordHook?.(record) } catch (error) {
            current.log?.('publish-channel-post-record-failed', { requestKey, message: error instanceof Error ? error.message : String(error) })
          }
        } else order.state = 'open'
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok, status: outcome.status, at: new Date(outcome.at).toISOString() }) }] }
      } catch (error) {
        order.state = 'open'
        current.log?.('publish-channel-post-failed', { requestKey, message: error instanceof Error ? error.message : String(error) })
        return fail('handler-error')
      }
    }
  }
}
