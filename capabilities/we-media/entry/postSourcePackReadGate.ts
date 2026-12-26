/**
 * 写帖群取数闸的产品侧判定（§9.36.2）：
 * - 只有 postgen 群正在跑的单才受影响；归属按 MCP 调用方标识或 DSH 会话里「待完成 tool/call」判定，
 *   归不到就透传（不拿这台共享 MCP 影响别的线）。
 * - `素材单` 一棒（苍鳞）放行取数并按（workKey、工具、规范化参数）记 ref；同单再次调同一读取只回 `pack-ref`；
 *   其它棒取数回 `pack-readonly`；已有缓存的同参调用先回 `pack-ref`。
 * - 缓存只在单内、随单结束清理，不跨单复用。
 */
import { createHash } from 'node:crypto'

import { readDshSessionPendingToolCalls } from '@platform/ai/agent/frameworks/dsh/dshRunUsage'
import { readDshRoomMemberSessions, type DshRoomMemberSession } from '@platform/ai/agent/frameworks/dsh/dshPostgenRoomMembers'
import { runningGroupTaskOrders } from '@platform/ai/agent/capabilities/groupTask'
import {
  setPostPackReadGatePorts,
  type PostPackReadGateDecision,
  type PostPackReadGatePorts
} from '@platform/desktop/main/mcp/postPackReadGate'

import {
  canonicalSourcePackArgs,
  isPostSourcePackReadTool
} from '../contracts/postSourcePack'

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : undefined
}

function textOf(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null
}

function sourcePackRefDigestOf(value: unknown): string {
  return createHash('sha256').update(canonicalSourcePackArgs(value)).digest('hex').slice(0, 8)
}

/**
 * 写帖群取数闸与苍鳞 sourcePack 共用的唯一 ref 生成：
 * 放行取数时回执带 `sourcePackRef`（苍鳞照抄进 sourcePack）；后续同参只回 pack-ref，ref 在包内必能命中。
 *
 * 哈希走 node:crypto，只放主进程入口；`contracts/postSourcePack.ts` 会被渲染层上下文引用，
 * 必须保持纯形状（不含 node-only 模块）。
 */
export function postSourcePackRefOf(toolName: string, args: unknown): string {
  const record = recordOf(args)
  const rawItemId = textOf(record?.itemId)
  const itemId = rawItemId ?? ''
  if (toolName === 'get_news_material') {
    return itemId === '' ? `news:q:${sourcePackRefDigestOf(args)}` : `news:${itemId}`
  }
  if (toolName === 'get_news_sentiment_item') {
    return itemId === '' ? `sentiment:q:${sourcePackRefDigestOf(args)}` : `sentiment:${itemId}`
  }
  if (toolName === 'get_blogger_posts') {
    return itemId === '' ? `blogger-post:q:${sourcePackRefDigestOf(args)}` : `blogger-post:${itemId}`
  }
  return `reading:${toolName}:${sourcePackRefDigestOf(args)}`
}

const POSTGEN_PREFIX = 'postgen:'
const POSTGEN_ROOM_STEP = '素材单'

type ActiveOrder = Readonly<{ workKey: string; currentStep: string; roomName: string }>
type PendingCall = Readonly<{ name: string; arguments: string }>

export type PostSourcePackReadGateDeps = Readonly<{
  orders?: () => readonly Readonly<{ workKey: string; currentStep: string }>[]
  membersOf?: (roomName: string) => readonly DshRoomMemberSession[]
  pendingOf?: (sessionId: string) => readonly PendingCall[] | undefined
  now?: () => number
}>

function roomNameOf(workKey: string): string {
  const body = workKey.slice(POSTGEN_PREFIX.length)
  const at = body.lastIndexOf('@')
  return at <= 0 ? '' : body.slice(0, at)
}

function activeOrdersOf(
  ordersOf: () => readonly Readonly<{ workKey: string; currentStep: string }>[]
): readonly ActiveOrder[] {
  const out: ActiveOrder[] = []
  for (const order of ordersOf()) {
    if (!order.workKey.startsWith(POSTGEN_PREFIX)) continue
    const roomName = roomNameOf(order.workKey)
    if (roomName === '') continue
    out.push(Object.freeze({ workKey: order.workKey, currentStep: order.currentStep, roomName }))
  }
  return out
}

function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

function pendingMatches(pending: readonly PendingCall[] | undefined, toolName: string, args: unknown): boolean {
  if (pending === undefined || pending.length === 0) return false
  const names = new Set([`mcp__macrobay__${toolName}`, toolName])
  const sameName = pending.filter((call) => names.has(call.name))
  if (sameName.length === 0) return false
  const wanted = canonicalSourcePackArgs(args)
  // 只认规范化参数精确一致：同名但参数不同的单个待完成调用不算命中，归不到就透传并记日志。
  return sameName.some((call) => {
    const parsed = parseArguments(call.arguments)
    return parsed !== undefined && canonicalSourcePackArgs(parsed) === wanted
  })
}

type Attribution = Readonly<{ order: ActiveOrder; member?: DshRoomMemberSession }>
type AttributionResult =
  | Readonly<{ ok: true; attribution: Attribution }>
  | Readonly<{
    ok: false
    reason: 'caller-none' | 'attribution-none' | 'multi-order' | 'members-unreadable'
    orders: readonly string[]
  }>

function attributeOf(input: Readonly<{
  toolName: string
  args: unknown
  caller?: string
  orders: readonly ActiveOrder[]
  membersOf: (roomName: string) => readonly DshRoomMemberSession[]
  pendingOf: (sessionId: string) => readonly PendingCall[] | undefined
}>): AttributionResult {
  const matches: Attribution[] = []
  let unreadableOrders = 0
  for (const order of input.orders) {
    const members = input.membersOf(order.roomName)
    if (members.length === 0) {
      unreadableOrders += 1
      continue
    }
    if (input.caller !== undefined && input.caller !== '') {
      const byCaller = members.find((member) => member.botId === input.caller || member.name === input.caller)
      if (byCaller !== undefined) {
        matches.push({ order, member: byCaller })
      }
      // 调用方标识存在时只认它；不拿别的成员的同名单个待完成调用兜底。
      continue
    }
    const byPending = members.find((member) =>
      pendingMatches(input.pendingOf(member.sessionId), input.toolName, input.args))
    if (byPending !== undefined) matches.push({ order, member: byPending })
  }
  const uniqueOrders = new Map(matches.map((match) => [match.order.workKey, match]))
  if (uniqueOrders.size === 1) {
    return Object.freeze({ ok: true, attribution: [...uniqueOrders.values()][0]! })
  }
  if (uniqueOrders.size > 1) {
    return Object.freeze({ ok: false, reason: 'multi-order', orders: Object.freeze([...uniqueOrders.keys()]) })
  }
  if (unreadableOrders === input.orders.length) {
    return Object.freeze({
      ok: false, reason: 'members-unreadable', orders: Object.freeze(input.orders.map((order) => order.workKey))
    })
  }
  return Object.freeze({
    ok: false,
    reason: input.caller !== undefined && input.caller !== '' ? 'caller-none' : 'attribution-none',
    orders: Object.freeze(input.orders.map((order) => order.workKey))
  })
}

export function createPostSourcePackReadGate(deps: PostSourcePackReadGateDeps = {}): PostPackReadGatePorts {
  const ordersOf = deps.orders ?? runningGroupTaskOrders
  const membersOf = deps.membersOf ?? ((roomName) => readDshRoomMemberSessions(roomName))
  const pendingOf = deps.pendingOf ?? ((sessionId) => readDshSessionPendingToolCalls(sessionId))
  /** workKey → 该单已取过的读取（cacheKey → ref）；随单结束清理，不跨单复用。 */
  const cache = new Map<string, Map<string, string>>()

  const prune = (orders: readonly ActiveOrder[]): void => {
    const live = new Set(orders.map((order) => order.workKey))
    for (const workKey of [...cache.keys()]) {
      if (!live.has(workKey)) cache.delete(workKey)
    }
  }

  return {
    decide: (input): PostPackReadGateDecision => {
      if (!isPostSourcePackReadTool(input.toolName)) return { action: 'allow' }
      const orders = activeOrdersOf(ordersOf)
      prune(orders)
      if (orders.length === 0) return { action: 'allow' }
      const resolved = attributeOf({
        toolName: input.toolName,
        args: input.args,
        ...(input.caller === undefined ? {} : { caller: input.caller }),
        orders,
        membersOf,
        pendingOf
      })
      if (!resolved.ok) {
        return {
          action: 'allow',
          audit: {
            reason: resolved.reason,
            ...(resolved.orders.length === 1 ? { workKey: resolved.orders[0]! } : { orders: resolved.orders })
          }
        }
      }
      const attribution = resolved.attribution
      const workKey = attribution.order.workKey
      const key = `${input.toolName}\u0000${canonicalSourcePackArgs(input.args)}`
      const seen = cache.get(workKey)?.get(key)
      if (seen !== undefined) return { action: 'pack-ref', ref: seen }
      if (attribution.order.currentStep !== POSTGEN_ROOM_STEP) return { action: 'pack-readonly' }
      const memberName = attribution.member?.name ?? ''
      const canglin = memberName === '' || memberName.includes('苍鳞')
      if (!canglin) return { action: 'pack-readonly' }
      const ref = postSourcePackRefOf(input.toolName, input.args)
      return { action: 'allow', token: { workKey, key, ref } }
    },
    note: ({ token }) => {
      const byKey = cache.get(token.workKey) ?? new Map<string, string>()
      if (!byKey.has(token.key)) byKey.set(token.key, token.ref)
      cache.set(token.workKey, byKey)
    }
  }
}

/** 产品启动时登记一次；传 null 清除。 */
export function wirePostSourcePackReadGate(active: boolean): void {
  setPostPackReadGatePorts(active ? createPostSourcePackReadGate() : null)
}
