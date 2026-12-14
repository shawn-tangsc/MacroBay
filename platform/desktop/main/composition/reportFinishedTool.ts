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
import { reportGroupTaskFinished, type ReportedFinishStatus } from '../bypassEmbed/bypassEmbedPostGenerationFinishReports'
import { runningGroupTaskOrders } from '../bypassEmbed/bypassEmbedGroupTaskSubmissions'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

export const REPORT_FINISHED_DONE = '已上报：本单结束'
export const REPORT_FINISHED_NO_ORDER = '现在没有在跑的单，无从上报结束；别去聊天记录里找单号。'
export const REPORT_FINISHED_AMBIGUOUS = '现在有多单在跑，无法确定上报哪一单：请让管理员只保留一单，或稍后再报。'
export const REPORT_FINISHED_BAD_STATUS = '上报状态只能是 succeeded／failed／refused 之一。'

export type ReportFinishedToolDeps = Readonly<{
  log?: LogFn
  ticketOf?: (ticket: string) => string | undefined
  orders?: typeof runningGroupTaskOrders
}>

export function createReportFinishedTool(deps: ReportFinishedToolDeps = {}): McpServerTool {
  const log = deps.log
  const ticketOf = deps.ticketOf ?? ((ticket: string) => postWorkKeyOfTicket(ticket))
  const ordersOf = deps.orders ?? runningGroupTaskOrders
  const fail = (text: string, reason: string) => ({
    content: [{ type: 'text' as const, text }],
    structuredContent: { ok: false, reason },
    isError: true
  })
  return {
    name: 'report_finished',
    description:
      '由群里判结束的人（巳蛇）调用：告诉平台「本单结束了」。status 传 succeeded／failed／refused，'
      + 'detail 写一句人话结论，push 可选（标题＋正文；不传就按记录的稿推）。'
      + '调了它，运行时立刻停轮询、写终态、推一条——不要再等发布回执。order 可不传（当前在跑的那一单）。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'succeeded／failed／refused 之一' },
        detail: { type: 'string', description: '一句人话结论（为什么结束）' },
        push: {
          type: 'object',
          description: '可选：要推给读者的标题与正文；不传就按记录的稿推',
          properties: { title: { type: 'string' }, body: { type: 'string' } }
        },
        order: { type: 'string', description: '可不传：不传就是当前在跑的那一单' }
      },
      required: ['status', 'detail']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { status?: unknown; detail?: unknown; push?: unknown; order?: unknown }
      const status = typeof input.status === 'string' ? input.status.trim() : ''
      const detail = typeof input.detail === 'string' ? input.detail.trim() : ''
      if (status !== 'succeeded' && status !== 'failed' && status !== 'refused') return fail(REPORT_FINISHED_BAD_STATUS, 'bad-status')
      const live = ordersOf()
      const orderText = typeof input.order === 'string' ? input.order.trim() : ''
      const workKey = orderText === ''
        ? (live.length === 1 ? live[0]!.workKey : '')
        : (ticketOf(orderText) ?? orderText)
      if (workKey === '') return fail(live.length === 0 ? REPORT_FINISHED_NO_ORDER : REPORT_FINISHED_AMBIGUOUS, 'no-order')
      if (!live.some((order) => order.workKey === workKey)) return fail(REPORT_FINISHED_NO_ORDER, 'no-order')
      const push = typeof input.push === 'object' && input.push !== null
        ? (input.push as { title?: unknown; body?: unknown })
        : undefined
      const first = reportGroupTaskFinished(workKey, {
        status: status as ReportedFinishStatus,
        detail: detail === '' ? '本单结束（没说原因）' : detail,
        ...(push === undefined || typeof push.title !== 'string' || typeof push.body !== 'string'
          ? {}
          : { push: { title: push.title, body: push.body } })
      })
      log?.('post-generation-reported-finished', { source: 'reported', status, after: first ? 'accepted' : 'duplicate' })
      return {
        content: [{ type: 'text' as const, text: `${REPORT_FINISHED_DONE}（${status}），记录会按这条收口。单号：${workKey}` }],
        structuredContent: { ok: true, order: workKey, status, duplicate: !first }
      }
    }
  }
}
