/**
 * Owner: platform/desktop/main/composition。
 *
 * `submit_delivery`：一条帖子单里**每棒交付的唯一提交通道**（用户 2026-12-14：
 * 「不能时候自己去聊天记录里面找啊」「也可以多次提交多次覆盖」）。
 *
 * ## 为什么要有它
 *
 * 原来一棒交了什么，是从群里那段话认出来的（先认首行标记，认不到按 actor 顺序猜）。猜错的表现
 * 就是选观点记成初判、正文永远等不到、整单不收口。现在由角色**显式提交**：单号、哪一步、原文、
 * 结构化字段，提交那一刻写下；群消息只留给人看和叫下一棒。
 *
 * ## 四条边界
 * ```
 * ① 只有这一条通道：写进运行时的提交台账（dshGroupTaskSubmissions），不直接写库；
 *    记录仍由运行时每轮按同一份台账写一版，界面/殿/推送读同一份。
 * ② 可覆盖、必留历史：同一步能交多次（改稿、退回重交），当前版取最后一次，前面每条都留着。
 * ③ 只挡逐字相同的重试（already-submitted），别的一律接受。
 * ④ 乱序拒绝（step-not-expected）：只有当前该交的那一步能写，不许抢着占位。
 * ```
 * 「谁交的」取该步应交付的人：MCP 工具没有调用者身份（与发布工具同一个限制），不编第三方。
 */
import type { McpServerTool } from '../../../../mcp/server'
import {
  groupTaskRooms,
  noteGroupTaskTerminalBlock,
  noteSubmitRejected,
  ordersOfRoom,
  runningGroupTaskOrders,
  submitGroupTaskDelivery,
  type SubmitDeliveryResult
} from '@platform/ai/agent/capabilities/groupTask'
import { lookupPostWorkKey } from './generatePostTool'
import { finishStateOf } from '@platform/ai/agent/capabilities/postGeneration'

/**
 * 产品侧注册的「步骤语义」（判据不在平台里复制一份）：
 * 11 个标记、标记→步名、字段归一、从原文解析字段、短号派生——全由产品实现，这里只调。
 * 与 `setPostGenerationRunner` 同一个模式：平台不许 import 产品代码（productBoundary 守卫）。
 */
export type SubmitDeliveryPorts = Readonly<{
  /** 11 个交付标记（带方括号，如 `【初判】`）。 */
  markers: readonly string[]
  stepNameOfMarker: (marker: string) => string | undefined
  /** 按留痕字段表归一 `fields`：只留该步的键、缺的写 null、嵌套键补齐。 */
  normalizeFields: (step: string, input: unknown) => Readonly<Record<string, unknown>> | undefined
  /** 没带 fields 时按同一张表从原文解析（取不到写 null）。 */
  fieldsFromContent: (step: string, content: string) => Readonly<Record<string, unknown>> | undefined
  /** 4 位短号（与开场、殿里显示同一个派生）。 */
  shortOrderId: (workKey: string) => string
  /** 可选：这一棒交完后要原样带给下一棒的交接块（如素材单的 sourcePack 原文包）。 */
  handoffBlock?: (step: string, fields: Readonly<Record<string, unknown>> | undefined) => string | undefined
}>

let ports: SubmitDeliveryPorts | null = null

/** 产品启动时注册一次；不注册时工具如实回「未接线」，不假装收下。 */
export function setSubmitDeliveryPorts(next: SubmitDeliveryPorts | null): void {
  ports = next
}

type LogFn = (event: string, fields?: Record<string, unknown>) => void

export const SUBMIT_DELIVERY_ACCEPTED = '已提交'
/** 单号认不出（不许猜成「最近一单」当没运气）。 */
/** 认不出给的单号（但可能只有一单在跑——那就告诉它「可以不传」，别让它去群里翻）。 */
export const SUBMIT_DELIVERY_UNKNOWN_ORDER = '认不出这个单号。**不用去群里翻单号**：不传 order 时，工具会绑定当前在跑的那一单并从结果里告诉你单号。'
/** 一条在跑的单都没有。 */
export const SUBMIT_DELIVERY_NO_ORDER = '现在没有在跑的单，没有可提交的任务；等这一单开跑后再交，别去聊天记录里找单号。'
/**
 * 这一单在**应用重启**后没接上（2026-12-14 真机）：不说「没有在跑的单」这种内部话，
 * 告诉它还能做什么——带群名上报，由平台按群里已交的那几棒收口。
 */
export function restartOrphanedMessageOf(room: string): string {
  return `群「${room}」那一单在应用重启后没接上，现在没法再往里交（记录里标了「应用重启，单没走完」）。`
    + '请带 room 调 report_finished 上报：平台会按群里已交的【正文】【标题】那几棒收口，稿子不会丢。'
}
/** 不止一单在跑：要模型指名，不许猜。 */
/** 多单在跑：只在这时才需要指名（正常单永远不用填）。 */
export const SUBMIT_DELIVERY_AMBIGUOUS = '现在有多单在跑，请指名：'
/** 现在不该交这一步。 */
export const SUBMIT_DELIVERY_STEP_NOT_EXPECTED = '现在不该交这一步：只交当前该交的那一棒。'
export const SUBMIT_DELIVERY_ALREADY = '这一步同一内容已经交过了：只认第一次，记录没变。'
export const SUBMIT_DELIVERY_EMPTY = '交的原文是空的：把这一棒的原文逐字发来，我不替你补。'
/** 标记不在全集里（写错标记不许静默吞掉）。 */
export function unknownStepMessage(markers: readonly string[]): string {
  return `这一步不认：只能交这 ${String(markers.length)} 种之一——${markers.join('／')}。`
}

/** 步骤名 → 标记（回给模型的话用标记，不拿内部步骤名说事）。 */
export function markerOfStep(markers: readonly string[], stepNameOfMarker: (marker: string) => string | undefined, step: string): string {
  const hit = markers.find((marker) => stepNameOfMarker(marker) === step)
  return hit === undefined ? step : hit.replace(/^【|】$/gu, '')
}

export type SubmitDeliveryToolDeps = Readonly<{
  log?: LogFn
  now?: () => number
  /** 用例注入：单号/群名 → workKey（生产走持久记录查单）。 */
  ticketOf?: (ticket: string) => string | undefined
  /** 用例注入：现在在跑的单一览（生产读运行时台账）。 */
  orders?: typeof runningGroupTaskOrders
  /** 用例注入：提交（生产写运行时台账）。 */
  submit?: typeof submitGroupTaskDelivery
  /** 用例注入：产品步骤语义（生产由产品启动时注册）。 */
  ports?: SubmitDeliveryPorts
}>

/** 单号解析：票据 → 完整单号原样 → 4 位短号；空就按「唯一在跑的一单」，不猜。 */
function orderOf(
  raw: string,
  orders: readonly Readonly<{ workKey: string }>[],
  ticketOf: (ticket: string) => string | undefined,
  shortOrderId: (workKey: string) => string
): Readonly<{ workKey: string } | { problem: 'unknown' | 'ambiguous' | 'none' }> {
  const value = raw.trim()
  if (value !== '') {
    const byTicket = ticketOf(value)
    if (byTicket !== undefined && orders.some((order) => order.workKey === byTicket)) return { workKey: byTicket }
    if (orders.some((order) => order.workKey === value)) return { workKey: value }
    const short = /^#?([0-9A-Z]{4})$/u.exec(value)
    const hit = short === null ? undefined : orders.find((order) => shortOrderId(order.workKey) === `#${short[1]}`)
    return hit === undefined ? { problem: 'unknown' } : { workKey: hit.workKey }
  }
  // 不传 order：只有一单在跑就直接绑定（用户 2026-12-14：不让模型去找号）。
  if (orders.length === 1) return { workKey: orders[0]!.workKey }
  return { problem: orders.length === 0 ? 'none' : 'ambiguous' }
}

/** §9.42：按宿主 roomId 取真实群名（读不到/对不上返回空串，不猜）。 */
async function roomNameOfRoomId(roomId: string): Promise<string> {
  if (roomId === '') return ''
  const rooms = groupTaskRooms()
  if (rooms === undefined) return ''
  try {
    const state = await rooms.readState()
    const list = state.ok ? (state.value as { rooms?: unknown } | null)?.rooms : undefined
    if (!Array.isArray(list)) return ''
    for (const entry of list) {
      const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
      const id = typeof record.id === 'string' ? record.id.trim() : ''
      const name = typeof record.name === 'string' ? record.name.trim() : ''
      if (id !== '' && id === roomId) return name
    }
    return ''
  } catch {
    return ''
  }
}

export function createSubmitDeliveryTool(deps: SubmitDeliveryToolDeps = {}): McpServerTool {
  const log = deps.log
  const now = deps.now ?? (() => Date.now())
  const ticketOf = deps.ticketOf ?? ((ticket: string) => lookupPostWorkKey(ticket).workKey)
  const ordersOf = deps.orders ?? runningGroupTaskOrders
  // 不叫 `submit*`：生产者门禁按名字认提交通知，凡是 `submit…(` 都要求能解析出事件 id；
  // 这一处是群任务交付，本来就没有通知事件，名字撞上只会被当成「解析不了的提交通知」而红。
  const deliver = deps.submit ?? submitGroupTaskDelivery

  const fail = (text: string, reason: string, extra: Record<string, unknown> = {}) => ({
    content: [{ type: 'text' as const, text }],
    structuredContent: { ok: false, reason, ...extra },
    isError: true
  })

  return {
    name: 'submit_delivery',
    description:
      '把这一棒的交付**显式提交**到这一单的记录里（每棒交稿必须先调它，再在群里发一条带标记的消息叫下一棒）。'
      + 'order **可以不传**：不传就绑定当前在跑的那一单，结果里会回单号（别去群里翻单号）；只有多单在跑时才需要指名。step 传 11 个标记之一；content 是原文逐字；'
      + 'fields 是这一步的结构化字段（开工卡 prep、大纲 outline、审稿 verdict/reason/round 等，缺的写 null）。'
      + '可以多次提交、后交覆盖前交（改稿、退回重交都是常态），历史全留；同一内容重复交只认第一次。'
      + '只能交当前该交的那一步（乱序会被拒），不许替别的棒交。',
    inputSchema: {
      type: 'object',
      properties: {
        room: { type: 'string', description: '当前群名（原样）；群名就是这一单的身份，按它定位最准' },
        roomId: { type: 'string', description: '宿主 roomId（知道就传，比群名更确定）' },
        order: { type: 'string', description: '可不传；不传就用当前在跑的那一单（工具会在结果里告诉你单号）' },
        step: { type: 'string', description: `11 个标记之一：${(ports?.markers ?? []).join('／')}` },
        content: { type: 'string', description: '这一棒的原文，逐字（不摘要、不改写、不截断）' },
        fields: { type: 'object', description: '这一步的结构化字段（键名固定；取不到的写 null）' }
      },
      required: ['step', 'content']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { order?: unknown; room?: unknown; roomId?: unknown; step?: unknown; content?: unknown; fields?: unknown }
      const orderText = typeof input.order === 'string' ? input.order : ''
      const roomText = typeof input.room === 'string' ? input.room.trim() : ''
      const roomIdText = typeof input.roomId === 'string' ? input.roomId.trim() : ''
      const stepText = typeof input.step === 'string' ? input.step.trim() : ''
      const content = typeof input.content === 'string' ? input.content : ''
      log?.('submit-delivery-enter', { hasOrder: orderText.trim() !== '', step: stepText, contentChars: content.length })

      const allLive = ordersOf()
      const roomIdRoom = await roomNameOfRoomId(roomIdText)
      const byRoomText = roomText === '' ? [] : ordersOfRoom(allLive, roomText)
      const byRoomId = roomIdRoom === '' ? [] : ordersOfRoom(allLive, roomIdRoom)
      // 定位顺序：room → roomId → order；多单时能唯一定位到在跑单才记平台终态阻塞。
      const byRoom = byRoomText.length > 0 ? byRoomText : byRoomId
      const uniqueLiveOf = (): Readonly<{ workKey: string }> | undefined => {
        if (byRoom.length === 1) return byRoom[0]
        if (byRoom.length > 1) return undefined
        if (orderText.trim() !== '') {
          const ticket = ticketOf(orderText.trim()) ?? orderText.trim()
          const hit = allLive.find((order) => order.workKey === ticket)
          if (hit !== undefined) return hit
        }
        if (roomText === '' && roomIdText === '' && orderText.trim() === '' && allLive.length === 1) return allLive[0]
        return undefined
      }
      const semantics = deps.ports ?? ports
      if (semantics === null) {
        log?.('submit-delivery-not-wired', {})
        // §9.42 A126 #4：平台通道未接线是不可重试的确定性阻塞；按定位到的唯一在跑单自动记终态阻塞信号，由运行时 failed 具名。
        const target = uniqueLiveOf()
        if (target !== undefined) {
          noteGroupTaskTerminalBlock({ workKey: target.workKey, code: 'platform-not-wired', reason: '平台提交通道未接线（不可重试）' })
        }
        return fail('提交通道未接线（产品侧没注册步骤语义）。', 'not-wired')
      }
      if (byRoom.length > 1) return fail(`群 ${roomText} 对上了 ${String(byRoom.length)} 条记录，请指名单号。`, 'ambiguous-room', { orders: byRoom.map((order) => order.workKey) })
      const live = byRoom.length === 1 ? byRoom : allLive
      const resolved = orderOf(orderText, live, ticketOf, semantics.shortOrderId)
      if ('problem' in resolved) {
        log?.('submit-delivery-order-unresolved', { problem: resolved.problem, liveOrders: live.length })
        if (resolved.problem === 'none') {
          /**
           * 2026-12-14 真机：内存里没有这一单，但记录里**还有**它（应用重启丢单）——不许回
           * 「现在没有在跑的单」这种内部话，得告诉它还能怎么救（带群名上报，兜底按群里已交的几棒收口）。
           */
          if (roomText !== '' && finishStateOf({ roomName: roomText }) === 'restart-orphaned') {
            log?.('submit-delivery-restart-orphaned', { room: roomText })
            return fail(restartOrphanedMessageOf(roomText), 'restart-orphaned', { room: roomText })
          }
          return fail(SUBMIT_DELIVERY_NO_ORDER, 'no-live-order')
        }
        if (resolved.problem === 'ambiguous') {
          const listed = live.map((order) => `${semantics.shortOrderId(order.workKey)}（${order.workKey}）`).join('；')
          return fail(`${SUBMIT_DELIVERY_AMBIGUOUS}${listed}`, 'ambiguous-order', { orders: live.map((order) => order.workKey) })
        }
        // 认不出给的值、但此刻只有一单在跑：直接告诉它「不传就行」，别去翻聊天记录。
        if (live.length === 1) {
          return {
            content: [{ type: 'text' as const, text: `${SUBMIT_DELIVERY_UNKNOWN_ORDER}现在只有一单在跑：${live[0]!.workKey}` }],
            structuredContent: { ok: false, reason: 'unknown-order', order: live[0]!.workKey },
            isError: true
          }
        }
        return fail(SUBMIT_DELIVERY_UNKNOWN_ORDER, 'unknown-order')
      }
      // 乱序与「有没有这一步」只判一处：台账按光标拒（这里不维护第二份进度）。
      const workKey = resolved.workKey
      const step = semantics.stepNameOfMarker(stepText)
      if (step === undefined) {
        log?.('submit-delivery-unknown-step', { step: stepText })
        // §9.42：未知标记属于结构拒绝；能定位到这一单时也要计入连续拒绝（只记内存，成功/换棒清零）。
        noteSubmitRejected({ workKey, reason: 'step-not-expected' })
        return fail(unknownStepMessage(semantics.markers), 'step-not-expected', { expected: semantics.markers })
      }

      // 没带 fields 就按原文解析（与回落同一张表、同一套解析器）：取不到写 null，不编。
      const fields = input.fields === undefined
        ? semantics.fieldsFromContent(step, content)
        : semantics.normalizeFields(step, input.fields)
      const result: SubmitDeliveryResult = deliver({
        workKey,
        step,
        content,
        ...(fields === undefined ? {} : { fields }),
        at: now()
      })
      if (!result.ok) {
        log?.('submit-delivery-rejected', { reason: result.reason, step })
        if (result.reason === 'content-empty') return fail(SUBMIT_DELIVERY_EMPTY, 'content-empty')
        if (result.reason === 'unknown-order') return fail(SUBMIT_DELIVERY_UNKNOWN_ORDER, 'unknown-order')
        const expected = result.expected === undefined ? undefined : markerOfStep(semantics.markers, semantics.stepNameOfMarker, result.expected)
        return fail(
          `${SUBMIT_DELIVERY_STEP_NOT_EXPECTED}${expected === undefined ? '' : `现在该交：${expected}。`}`,
          'step-not-expected',
          ...(expected === undefined ? [] : [{ expected }])
        )
      }
      const marker = markerOfStep(semantics.markers, semantics.stepNameOfMarker, step)
      const handoff = semantics.handoffBlock?.(step, fields) ?? ''
      const withHandoff = (text: string): string => handoff === '' ? text : `${text}\n\n${handoff}`
      if (result.duplicate) {
        log?.('submit-delivery-duplicate', { step, attempt: result.attempt })
        return {
          content: [{ type: 'text' as const, text: withHandoff(`${SUBMIT_DELIVERY_ALREADY}（${marker}）`) }],
          structuredContent: { ok: true, duplicate: true, step: marker, who: result.who, at: new Date(result.at).toISOString(), attempt: result.attempt, order: workKey }
        }
      }
      log?.('submit-delivery-accepted', { step, attempt: result.attempt })
      return {
        content: [{
          type: 'text' as const,
          text: withHandoff(`${SUBMIT_DELIVERY_ACCEPTED}：${marker}（第 ${String(result.attempt)} 次，谁：${result.who}），记录已更新。单号：${workKey}`)
        }],
        structuredContent: {
          ok: true,
          duplicate: false,
          step: marker,
          who: result.who,
          at: new Date(result.at).toISOString(),
          attempt: result.attempt,
          order: workKey
        }
      }
    }
  }
}
