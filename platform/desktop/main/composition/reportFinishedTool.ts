/**
 * Owner: platform/desktop/main/composition。
 *
 * `report_finished`：**群里的人判完自己上报结束**（用户 2026-12-14：「群里判断结束，应该要上报呀」）。
 *
 * 之前结束由业务盯着「发布成功回执」判，稿定稿了还在等回执 → 永远 running、殿上一直「进行中」。
 * 现在：巳蛇调这个工具＝「本单结束」；运行时收到就停轮询、写终态、按内容推一条。
 * 没上报时业务还有「稿齐自动收口」兜底（来源记 auto）。
 */
import type { McpServerTool } from '../../../mcp/server'
import { postWorkKeyOfTicket } from './generatePostTool'
import { fallbackFinishOf, reportGroupTaskFinished, type FallbackFinishResult, type ReportedFinishStatus } from '../bypassEmbed/bypassEmbedPostGenerationFinishReports'
import { ordersOfRoom, runningGroupTaskOrders } from '../bypassEmbed/bypassEmbedGroupTaskSubmissions'
import { groupTaskRooms } from '../bypassEmbed/bypassEmbedGroupTaskRooms'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

export const REPORT_FINISHED_DONE = '已上报：本单结束'
export const REPORT_FINISHED_NO_ORDER = '现在没有在跑的单，无从上报结束；别去聊天记录里找单号。'
export const REPORT_FINISHED_AMBIGUOUS = '现在有多单在跑，无法确定上报哪一单：请让管理员只保留一单，或稍后再报。'
/** 群里有记录、但这一单没挂上（业务侧没上报）：允许兜底补记一条并立刻收口。 */
export const REPORT_FINISHED_FALLBACK_DONE = '已兜底收口：这一单在平台上没有挂上记录，我按群里的最后一版稿子补了一条记录（标注「小道童兜底补记（业务侧未上报）」）。署名仍是这条业务线。'
export const REPORT_FINISHED_ALREADY = '已经收口，不重复上报。'
export const REPORT_FINISHED_NO_POST = '这个群里没有找到正文，无法兜底收口：请先把这一版稿子发在群里。'
export const REPORT_FINISHED_NOT_WIRED = '兜底收口未接线（产品侧没注册记录写入），这一单先不假装收口。'
export const REPORT_FINISHED_BAD_STATUS = '上报状态只能是 succeeded／failed／refused 之一。'

export type ReportFinishedToolDeps = Readonly<{
  log?: LogFn
  ticketOf?: (ticket: string) => string | undefined
  orders?: typeof runningGroupTaskOrders
  now?: () => number
  /** 兜底用：从群里取最后一版正文原文（逐字）。生产走宿主 room-progress；取不到就 undefined。 */
  lastPostOf?: (roomName: string) => Promise<string | undefined> | string | undefined
  /** 兜底收口通道（产品注册记录写入）；用例可注入。 */
  fallback?: (request: Parameters<typeof fallbackFinishOf>[0]) => FallbackFinishResult
}>

/**
 * 群里**最后一版正文原文**（逐字）：按群名取 roomId → 读 room-progress → 取最后一条「真人发言」。
 * 只读、不猜：读不到（未接线／群不在／没有真消息）一律 undefined，由工具如实回「没找到正文」。
 */
async function lastPostInRoom(roomName: string): Promise<string | undefined> {
  const rooms = groupTaskRooms()
  if (rooms === undefined) return undefined
  try {
    const id = await rooms.roomIdByName(roomName)
    if (!id.ok || id.value === null) return undefined
    const progress = await rooms.progress(id.value)
    if (!progress.ok) return undefined
    const rows = progress.value.flatMap((entry) => entry.replies)
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]
      if (typeof row !== 'object' || row === null) continue
      const record = row as Record<string, unknown>
      // 状态行（paused/missed/done）与用户行不算「稿子」：只认真人（机器人）发的那句话。
      if (typeof record.kind === 'string') continue
      if (typeof record.botId !== 'string' && typeof record.who !== 'string') continue
      const text = typeof record.text === 'string' ? record.text : ''
      if (text.trim() !== '') return text
    }
    return undefined
  } catch {
    return undefined
  }
}

export function createReportFinishedTool(deps: ReportFinishedToolDeps = {}): McpServerTool {
  const log = deps.log
  const ticketOf = deps.ticketOf ?? ((ticket: string) => postWorkKeyOfTicket(ticket))
  const ordersOf = deps.orders ?? runningGroupTaskOrders
  const now = deps.now ?? (() => Date.now())
  const fallback = deps.fallback ?? fallbackFinishOf
  const lastPostOf = deps.lastPostOf ?? lastPostInRoom
  const fail = (text: string, reason: string) => ({
    content: [{ type: 'text' as const, text }],
    structuredContent: { ok: false, reason },
    isError: true
  })
  return {
    name: 'report_finished',
    description:
      '由群里判结束的人（巳蛇）调用：告诉平台「本单结束了」。status 传 succeeded／failed／refused，'
      + 'detail 写一句人话结论（驳回／失败时这句就是推给读者的正文）。**不要重贴正文**：成稿早在记录里，推送由平台取 payload.post。'
      + '调了它，运行时立刻停轮询、写终态、推一条——不要再等发布回执。order 可不传（当前在跑的那一单）。'
      + '**业务侧没上报、这一单在平台查不到时**：带 room 调它＝兜底收口——按群里最后一版稿子补一条记录并收口'
      + '（标「小道童兜底补记（业务侧未上报）」，署名仍是业务线），同一群只补一次。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'succeeded／failed／refused 之一' },
        detail: { type: 'string', description: '一句人话结论（为什么结束；驳回／失败时这句就是推给读者的正文）' },
        room: { type: 'string', description: '当前群名（原样）；按群名定位这一单最准' },
        order: { type: 'string', description: '可不传：不传就是当前在跑的那一单' }
      },
      required: ['status', 'detail']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { status?: unknown; detail?: unknown; room?: unknown; order?: unknown }
      const status = typeof input.status === 'string' ? input.status.trim() : ''
      const detail = typeof input.detail === 'string' ? input.detail.trim() : ''
      if (status !== 'succeeded' && status !== 'failed' && status !== 'refused') return fail(REPORT_FINISHED_BAD_STATUS, 'bad-status')
      const allLive = ordersOf()
      const roomText = typeof input.room === 'string' ? input.room.trim() : ''
      const byRoom = roomText === '' ? [] : ordersOfRoom(allLive, roomText)
      if (byRoom.length > 1) return fail(`群 ${roomText} 对上了 ${String(byRoom.length)} 条记录，请指名单号。`, 'ambiguous-room')
      /**
       * 群里查不到这一单 → **兜底收口**（用户 2026-12-14）：业务侧没上报时，小道童代劳上报。
       * 只代劳这一步：稿子取群里最后一版原文逐字，记录仍挂业务线属主，不改稿、不换署名。
       */
      if (roomText !== '' && byRoom.length === 0) {
        const body = await lastPostOf(roomText)
        if (body === undefined || body.trim() === '') return fail(REPORT_FINISHED_NO_POST, 'no-post-in-room')
        const result = fallback({
          roomName: roomText,
          status: status as ReportedFinishStatus,
          detail: detail === '' ? '本单结束（没说原因）' : detail,
          body,
          at: now()
        })
        if (!result.ok) {
          return fail(result.reason === 'not-wired' ? REPORT_FINISHED_NOT_WIRED : `兜底收口没成：${result.reason}`, result.reason)
        }
        log?.('post-generation-reported-finished', { source: 'fallback', status, room: roomText, order: result.order, duplicate: result.duplicate })
        return {
          content: [{ type: 'text' as const, text: `${result.duplicate ? REPORT_FINISHED_ALREADY : REPORT_FINISHED_FALLBACK_DONE}单号：${result.order}` }],
          structuredContent: { ok: true, order: result.order, status, fallback: true, duplicate: result.duplicate }
        }
      }
      const live = byRoom.length === 1 ? byRoom : allLive
      const orderText = typeof input.order === 'string' ? input.order.trim() : ''
      const workKey = orderText === ''
        ? (live.length === 1 ? live[0]!.workKey : '')
        : (ticketOf(orderText) ?? orderText)
      if (workKey === '') return fail(live.length === 0 ? REPORT_FINISHED_NO_ORDER : REPORT_FINISHED_AMBIGUOUS, 'no-order')
      if (!live.some((order) => order.workKey === workKey)) {
        return fail(orderText === '' ? REPORT_FINISHED_NO_ORDER : `这一单没有记录：${orderText}。补救：用同一条素材调 generate_post 重开一单。`, 'no-record')
      }
      const first = reportGroupTaskFinished(workKey, {
        status: status as ReportedFinishStatus,
        detail: detail === '' ? '本单结束（没说原因）' : detail
      })
      log?.('post-generation-reported-finished', { source: 'reported', status, after: first ? 'accepted' : 'duplicate' })
      return {
        content: [{ type: 'text' as const, text: `${REPORT_FINISHED_DONE}（${status}），记录会按这条收口。单号：${workKey}` }],
        structuredContent: { ok: true, order: workKey, status, duplicate: !first }
      }
    }
  }
}
