import type { McpServerTool } from '../../../../mcp/server'
import { publishChannelPostCore } from '@platform/channels/publishChannelPostCore'
import { runningGroupTaskOrders } from '@platform/ai/agent/capabilities/groupTask'

/**
 * 巳蛇自己发帖：平台 MCP 工具 `publish_channel_post`（2026-12-12「谁写谁发、谁发谁记账」）。
 *
 * 2026-12-25 §9.15：投递与记账核心抽到 `@platform/channels/publishChannelPostCore`，与生成工作流
 * 收口时的自动兜底共用同一发布口；这里只剩**参数解析与回执映射**。
 * 产品工具面只映射只读工具、非只读一律要审批；内嵌 bot 共用一份 MCP 与一个口令、`call(input)` 没有
 * 调用者身份——「只开给巳蛇」在可见性上做不到。权限因此靠**一次性派活凭据**：工作流开单拿一把，
 * 只写进群开场；工具校验凭据＋单在待发＋没发过。凭据与正文都不进日志。
 */
export const PUBLISH_ORDER_TTL_MS = 30 * 60 * 1000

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
  // 2026-12-12 真机：巳蛇传的是不带 `#` 的短号（FAH0／S1ER），旧正则只认 `#XXXX`，
  // 于是把短号当完整单号落了库（publish_post.id = S1ER），按完整号永远查不到。
  const short = /^#?([0-9A-Z]{4})$/u.exec(trimmed)
  if (short !== null) return shortAliases.get(`#${short[1]}`)
  return trimmed === '' ? undefined : trimmed
}

export function createPublishChannelPostTool(): McpServerTool {
  return {
    name: 'publish_channel_post',
    description: '把这一单的定稿整篇原样发到读者已启用的频道：text 就是群里那篇（第一行标题、空一行、后面正文），'
      + '投递逐字发出、不拼不拆。只认单号（短号或完整号），同一单只成功发一次；'
      + '返回 status（sent/failed/no-channel/unconfirmed）与时刻。失败/无通道也会把稿与失败尝试写回记录（不标已发）。'
      + '「审不过不许发」由巳蛇的身份规矩把关。',
    inputSchema: {
      type: 'object',
      properties: {
        requestKey: { type: 'string', description: '可不传：不传就由运行时内部生成（用户 2026-12-14：单号不该由角色去找）' },
        text: { type: 'string', description: '群里那篇定稿原样（第一行标题、空一行、后面正文）；投递逐字发出，不拼不拆' }
      },
      required: ['text'],
      additionalProperties: false
    },
    async call(input: unknown) {
      const fail = (code: string) => ({ content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, code }) }] })
      if (input === null || typeof input !== 'object') return fail('invalid-input')
      const value = input as Record<string, unknown>
      const rawOrderId = typeof value.requestKey === 'string' ? value.requestKey.trim() : ''
      const text = typeof value.text === 'string' ? value.text.trim() : ''
      /**
       * 单号**可选**（用户 2026-12-14「单号不要不行吗」）：给了就按它记账；不传就由运行时内部生成——
       * 单号是平台记账用的，不该让写稿的人去找。给了但认不出（如群里抄来的短号）仍如实说认不出。
       */
      const resolved = rawOrderId === '' ? undefined : resolveOrderId(rawOrderId)
      if (rawOrderId !== '' && resolved === undefined) return fail('unknown-short-id')
      /**
       * 没给单号时先绑**当前在跑的那一单**（2026-12-14：同一单只投一次要靠单号对上，
       * 每次生成一个 pub- 号就对不上了）。没有在跑的单才现生成一个。
       */
      const live = resolved === undefined ? runningGroupTaskOrders() : []
      const requestKey = resolved ?? (live.length === 1 ? live[0]!.workKey : `pub-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`)
      const outcome = await publishChannelPostCore({ requestKey, text })
      if (outcome.code !== undefined) return fail(outcome.code)
      const payload = {
        ok: outcome.ok,
        ...(outcome.status === undefined ? {} : { status: outcome.status }),
        ...(outcome.at === undefined ? {} : { at: new Date(outcome.at).toISOString() }),
        ...(outcome.skipped === undefined ? {} : { skipped: outcome.skipped }),
        ...(outcome.recordFailed === undefined ? {} : { recordFailed: outcome.recordFailed })
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }] }
    }
  }
}
