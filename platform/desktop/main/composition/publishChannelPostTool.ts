import { randomBytes } from 'node:crypto'

import type { McpServerTool } from '../../../mcp/server'
import { markPostPublished, postSenderHeadOf, wasPostNotifiedOf } from '../bypassEmbed/bypassEmbedPostDeliveryOnce'
import { runningGroupTaskOrders } from '@platform/ai/agent/frameworks/dsh/bypassEmbedGroupTaskSubmissions'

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
  /** 从整篇第一行切出来的标题（内部记账用，不让调用方分两个字段）。 */
  title: string
  /** 第一行之后的部分（内部记账用）。 */
  body: string
  status: PublishDeliveryState
  at: number
}>

let ports: Readonly<{
  deliver: (input: Readonly<{ requestKey: string; text: string }>) =>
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
  // 2026-12-12 真机：巳蛇传的是不带 `#` 的短号（FAH0／S1ER），旧正则只认 `#XXXX`，
  // 于是把短号当完整单号落了库（publish_post.id = S1ER），按完整号永远查不到。
  const short = /^#?([0-9A-Z]{4})$/u.exec(trimmed)
  if (short !== null) return shortAliases.get(`#${short[1]}`)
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
    deliver: async ({ requestKey, text }) => {
      const enabled = input.channels.list().filter((channel) => channel.requestedEnabled)
      if (enabled.length === 0) return { status: 'no-channel' as const, at: Date.now() }
      const outcomes: string[] = []
      for (const channel of enabled) {
        const results = await input.delivery.deliverToEnabledTargets({
          channelId: channel.id, agentId: channel.agentId,
          source: 'agent-notify', sourceId: `post:${requestKey}:v1`, text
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

export function publishedResultOf(requestKey: string): PublishOrderRecord | undefined {
  return results.get(requestKey)
}

export function createPublishChannelPostTool(): McpServerTool {
  return {
    name: 'publish_channel_post',
    description: '把这一单的定稿整篇原样发到读者已启用的频道：text 就是群里那篇（第一行标题、空一行、后面正文），'
      + '投递逐字发出、不拼不拆。只认单号（短号或完整号），同一单只发一次；'
      + '返回 status（sent/failed/no-channel/unconfirmed）与时刻。「审不过不许发」由巳蛇的身份规矩把关。',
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
      // 唯一判据：整篇（第一行标题＋空行＋正文）不能空、不能只有一行标题没有正文。
      const [firstLine = '', ...restLines] = text.split('\n')
      if (text === '' || restLines.join('\n').trim() === '') return fail('empty-post')
      // 记录侧自己切：标题＝第一行，其余＝正文（不让调用方分两个字段）。
      const title = firstLine.trim()
      const body = restLines.join('\n').trim()
      const current = ports
      if (current === null) return fail('not-configured')
      /**
       * 同一单只投一次（2026-12-14 真机）：结束通知已经往频道推过这一单，就不再发第二条。
       * 判据只按单号（登记在 `bypassEmbedPostDeliveryOnce`），不看正文内容。
       */
      if (wasPostNotifiedOf(requestKey)) {
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, status: 'sent', skipped: 'already-notified' }) }] }
      }
      /**
       * 发送者头（2026-12-14 用户「这个推送的巳蛇的头呢」）：频道里那条也要 `🐍 巳蛇 · 新闻编辑部`。
       * 头从角色表取（产品启动时注册的 provider），平台不手写；text 已自带同一行头时不叠第二行；
       * **记录里仍只切第一行标题、其余正文**——发送者头不进 payload.post。
       */
      const head = postSenderHeadOf()
      const headLine = head === '' ? '' : head
      const alreadyHeaded = headLine !== '' && text.startsWith(headLine)
      const outgoing = alreadyHeaded || headLine === '' ? text : `${headLine}\n${text}`
      try {
        const outcome = await current.deliver({ requestKey, text: outgoing })
        const ok = outcome.status === 'sent' || outcome.status === 'unconfirmed'
        if (ok) {
          markPostPublished(requestKey)
          const record: PublishOrderRecord = Object.freeze({ requestKey, title, body, status: outcome.status, at: outcome.at })
          results.set(requestKey, record)
          // 稿发出去了、记录没落库：不许只 warn——结果里带 record-failed，调用方必须看到。
          let recordFailed: string | undefined
          try { recordHook?.(record) } catch (error) {
            recordFailed = error instanceof Error ? error.message : String(error)
            current.log?.('publish-channel-post-record-failed', { requestKey, message: recordFailed })
          }
          return { content: [{ type: 'text' as const, text: JSON.stringify({ ok, status: outcome.status, at: new Date(outcome.at).toISOString(), ...(recordFailed === undefined ? {} : { recordFailed }) }) }] }
        }
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok, status: outcome.status, at: new Date(outcome.at).toISOString() }) }] }
      } catch (error) {
        current.log?.('publish-channel-post-failed', { requestKey, message: error instanceof Error ? error.message : String(error) })
        return fail('handler-error')
      }
    }
  }
}
