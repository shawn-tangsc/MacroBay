/**
 * 写帖群取数闸的产品侧判定（§9.36.2）：
 * - 只有 postgen 群正在跑的单才受影响；归属按 MCP 调用方标识或 DSH 会话里「待完成 tool/call」判定，
 *   归不到就透传（不拿这台共享 MCP 影响别的线）。
 * - `素材单` 一棒（苍鳞）放行取数并按（workKey、工具、规范化参数）记 ref；同单再次调同一读取只回 `pack-ref`；
 *   其它棒取数回 `pack-readonly`；已有缓存的同参调用先回 `pack-ref`。
 * - 缓存只在单内、随单结束清理，不跨单复用。
 */
import { readDshSessionPendingToolCalls } from '@platform/ai/agent/frameworks/dsh/dshRunUsage'
import { readDshRoomMemberSessions, type DshRoomMemberSession } from '@platform/ai/agent/frameworks/dsh/dshPostgenRoomMembers'
import { runningGroupTaskOrders } from '@platform/ai/agent/capabilities/groupTask'
import {
  setPostPackReadGatePorts,
  type PostPackReadGateDecision,
  type PostPackReadGatePorts
} from '@platform/desktop/main/mcp/postPackReadGate'
import { createHash } from 'node:crypto'

import { isPostSourcePackReadTool } from '../contracts/postSourcePack'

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

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

function digestOf(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex').slice(0, 8)
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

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
  const wanted = canonicalJson(args)
  if (sameName.some((call) => canonicalJson(parseArguments(call.arguments)) === wanted)) return true
  return sameName.length === 1
}

/** 稳定 ref：同类源给可读前缀，其余按工具+参数指纹；不联网、不回显正文。 */
export function postSourcePackRefOf(toolName: string, args: unknown): string {
  const record = recordOf(args)
  const itemId = textOf(record?.itemId)
  if (toolName === 'get_news_material') {
    return itemId === '' ? `news:q:${digestOf(args)}` : `news:${itemId}`
  }
  if (toolName === 'get_news_sentiment_item') {
    return itemId === '' ? `sentiment:q:${digestOf(args)}` : `sentiment:${itemId}`
  }
  if (toolName === 'get_blogger_posts') {
    return itemId === '' ? `blogger-post:q:${digestOf(args)}` : `blogger-post:${itemId}`
  }
  return `reading:${toolName}:${digestOf(args)}`
}

type Attribution = Readonly<{ order: ActiveOrder; member?: DshRoomMemberSession }>

function attributeOf(input: Readonly<{
  toolName: string
  args: unknown
  caller?: string
  orders: readonly ActiveOrder[]
  membersOf: (roomName: string) => readonly DshRoomMemberSession[]
  pendingOf: (sessionId: string) => readonly PendingCall[] | undefined
}>): Attribution | undefined {
  const matches: Attribution[] = []
  for (const order of input.orders) {
    const members = input.membersOf(order.roomName)
    if (members.length === 0) continue
    if (input.caller !== undefined && input.caller !== '') {
      const byCaller = members.find((member) => member.botId === input.caller || member.name === input.caller)
      if (byCaller !== undefined) {
        matches.push({ order, member: byCaller })
        continue
      }
    }
    const byPending = members.find((member) =>
      pendingMatches(input.pendingOf(member.sessionId), input.toolName, input.args))
    if (byPending !== undefined) matches.push({ order, member: byPending })
  }
  const uniqueOrders = new Map(matches.map((match) => [match.order.workKey, match]))
  if (uniqueOrders.size !== 1) return undefined
  return [...uniqueOrders.values()][0]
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
      const attribution = attributeOf({
        toolName: input.toolName,
        args: input.args,
        ...(input.caller === undefined ? {} : { caller: input.caller }),
        orders,
        membersOf,
        pendingOf
      })
      if (attribution === undefined) return { action: 'allow' }
      const workKey = attribution.order.workKey
      const key = `${input.toolName}\u0000${canonicalJson(input.args)}`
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
