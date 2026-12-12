import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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
let aliasFilePathOverride: string | undefined

/** 装配处显式指定落盘位置；不指定就不落盘（单测与未接线时不往真实数据目录里写）。 */
export function setShortOrderAliasFile(path: string | undefined): void {
  aliasFilePathOverride = path
}

function aliasFilePath(): string | undefined {
  if (aliasFilePathOverride !== undefined) return aliasFilePathOverride
  const dir = process.env.MACROBAY_DATA_DIR
  return dir === undefined || dir === '' ? undefined : join(dir, 'short-order-aliases.json')
}

function readAliasFile(): Record<string, string> {
  const file = aliasFilePath()
  if (file === undefined) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return parsed !== null && typeof parsed === 'object' ? parsed as Record<string, string> : {}
  } catch { return {} }
}

export function registerShortOrderAlias(short: string, requestKey: string): void {
  const key = short.startsWith('#') ? short : `#${short}`
  if (!shortAliases.has(key)) shortAliases.set(key, requestKey)
  // 2026-12-13 真机：别名只留在开场那一侧内存里，发布工具（另一处）查不到 → missing-request-key。
  // 落盘一份，两侧共用；写失败不抛（注册本身不能让开场失败）。
  try {
    const path = aliasFilePath()
    if (path === undefined) return
    const file = readAliasFile()
    if (file[key] === undefined) {
      file[key] = requestKey
      writeFileSync(path, JSON.stringify(file), { mode: 0o600 })
    }
  } catch { /* 落盘失败只影响跨进程反查，不影响本进程 */ }
}

/** 工具入口用：给短号或完整号，返回完整 requestKey；认不出就 undefined。 */
export function resolveOrderId(value: string): string | undefined {
  const trimmed = value.trim()
  // 2026-12-12 真机：巳蛇传的是不带 `#` 的短号（FAH0／S1ER），旧正则只认 `#XXXX`，
  // 于是把短号当完整单号落了库（publish_post.id = S1ER），按完整号永远查不到。
  const short = /^#?([0-9A-Z]{4})$/u.exec(trimmed)
  if (short !== null) return shortAliases.get(`#${short[1]}`) ?? readAliasFile()[`#${short[1]}`]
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
        requestKey: { type: 'string', description: '这一单的单号' },
        text: { type: 'string', description: '群里那篇定稿原样（第一行标题、空一行、后面正文）；投递逐字发出，不拼不拆' }
      },
      required: ['requestKey', 'text'],
      additionalProperties: false
    },
    async call(input: unknown) {
      const fail = (code: string) => ({ content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, code }) }] })
      const unknownShortId = (short: string) => ({
        content: [{ type: 'text' as const, text: JSON.stringify({
          ok: false, code: 'unknown-short-id',
          note: `短号 ${short} 反查不到完整单号：短号只在开场那一次登记，不要自己拼号`
        }) }]
      })
      if (input === null || typeof input !== 'object') return fail('invalid-input')
      const value = input as Record<string, unknown>
      const rawOrderId = typeof value.requestKey === 'string' ? value.requestKey.trim() : ''
      // 群里给人看的是 4 位短号，机器要的是完整 requestKey：这里反查，语义不变（幂等仍按完整号）。
      const requestKey = rawOrderId === '' ? '' : (resolveOrderId(rawOrderId) ?? '')
      const text = typeof value.text === 'string' ? value.text.trim() : ''
      // 单号缺了要单独说清（真机：群里没把单号传过去，巳蛇拿素材时刻乱猜，连撞三次 no-order）。
      // 4 位短号（带不带 `#` 都算）反查不到时必须说「这个短号不认得」，不许说成「没给单号」——
      // 两句话让模型做两件相反的事：一个是去问号，一个是以为号丢了再猜一个。
      if (requestKey === '') return /^#?[0-9A-Z]{4}$/u.test(rawOrderId) ? unknownShortId(rawOrderId) : fail('missing-request-key')
      // 模型自己拼的键（如 `post:RWXN:v1`）不许当单号；已发出的单还要说清「是键不认得」不是「没发出」。
      if (/:/u.test(requestKey)) {
        const already = publishedResultOf(requestKey)
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({
            ok: false, code: 'invalid-request-key',
            note: already === undefined ? '键不认得：单号只用开场那一行，不要自己拼' : '这单已经发出，这次是键不认得'
          }) }]
        }
      }
      // 唯一判据：整篇（第一行标题＋空行＋正文）不能空、不能只有一行标题没有正文。
      const [firstLine = '', ...restLines] = text.split('\n')
      if (text === '' || restLines.join('\n').trim() === '') return fail('empty-post')
      // 记录侧自己切：标题＝第一行，其余＝正文（不让调用方分两个字段）。
      const title = firstLine.trim()
      const body = restLines.join('\n').trim()
      const current = ports
      if (current === null) return fail('not-configured')
      // 凭据已拆：工具只校验单号与幂等（同一单不重复发）。
      // 2026-12-13 真机：发成功之后又来一次重复调用，旧写法回 `already-published`（ok:false）——
      // 群里最后一句就被这次「失败」改写成「未发出」。已发出的单再调，必须**返回既有结果**：
      // 幂等不是「再报一次错」，是「同一件事只有一个答案」。
      const published = results.get(requestKey)
      if (published !== undefined) {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify({
            ok: true, status: published.status, at: new Date(published.at).toISOString(), alreadyPublished: true
          }) }]
        }
      }
      try {
        const outcome = await current.deliver({ requestKey, text })
        const ok = outcome.status === 'sent' || outcome.status === 'unconfirmed'
        if (ok) {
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
