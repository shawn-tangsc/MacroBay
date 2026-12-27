/**
 * Owner: platform/desktop/main/composition。
 *
 * `report_finished`：**群里的人判完自己上报结束**（用户 2026-12-14：「群里判断结束，应该要上报呀」）。
 *
 * 之前结束由业务盯着「发布成功回执」判，稿定稿了还在等回执 → 永远 running、殿上一直「进行中」。
 * 现在：巳蛇调这个工具＝「本单结束」；运行时收到就停轮询、写终态、按内容推一条。
 * 没上报时业务还有「稿齐自动收口」兜底（来源记 auto）。
 */
import type { McpServerTool } from '../../../../mcp/server'
import { lookupPostWorkKey } from './generatePostTool'
import { fallbackFinishOf, finishStateOf, getPostLookup, reportGroupTaskFinished, type FallbackFinishResult, type ReportedFinishStatus } from '@platform/ai/agent/capabilities/postGeneration'
import { groupTaskRedoPendingOf, ordersOfRoom, runningGroupTaskOrders } from '@platform/ai/agent/capabilities/groupTask'
import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import { beginChiefWorkLog } from '../../chiefWorkLog'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

export const REPORT_FINISHED_DONE = '已上报：本单结束'
export const REPORT_FINISHED_NO_ORDER = '现在没有在跑的单，无从上报结束；别去聊天记录里找单号。'
export const REPORT_FINISHED_AMBIGUOUS = '现在有多单在跑，无法确定上报哪一单：请让管理员只保留一单，或稍后再报。'
/** 群里有记录、但这一单没挂上（业务侧没上报）：允许兜底补记一条并立刻收口。 */
export const REPORT_FINISHED_FALLBACK_DONE = '已兜底收口：这一单在平台上没有挂上记录，我按群里的最后一版稿子补了一条记录（标注「小道童兜底补记（业务侧未上报）」）。署名仍是这条业务线。'
export const REPORT_FINISHED_ALREADY = '已经收口，不重复上报。'
export const REPORT_FINISHED_NO_POST = '这个群里没有找到正文，无法兜底收口：请先把这一版稿子发在群里。'
export const REPORT_FINISHED_NOT_WIRED = '兜底收口未接线（产品侧没注册记录写入），这一单先不假装收口。'
/** 业务自己做完了：兜底不许再动（用户 2026-12-14「业务自己做了，小道童就不做了」）。 */
export const REPORT_FINISHED_BUSINESS_DONE = '业务已收口，无需兜底（记录与推送都没有改动）。'
/** 稿已经发出去了：不重复兜底、不重复推送。 */
export const REPORT_FINISHED_ALREADY_DELIVERED = '稿已发出，不重复兜底（记录与推送都没有改动）。'
/** 之前已经兜底过：业务再来也不重复。 */
export const REPORT_FINISHED_FALLBACK_EXISTS = '已由小道童兜底收口，不重复上报。'
/** 唯一该拒的一种：一个定位信息都没有（单号／群名／roomId 都没给，也没有显式成品）。 */
export const REPORT_FINISHED_NO_LOCATOR = '给我单号或群名（roomId 也行），我才能把这单收掉。'
/** 收口成功但正文没取到：不假装有稿，记录里标「正文未取到」。 */
export const REPORT_FINISHED_FALLBACK_NO_BODY = '已收口（正文未取到，记录里标了「未取到（业务侧未上报）」，没有推送）。单号：'
export const REPORT_FINISHED_BAD_STATUS = '上报状态只能是 succeeded／failed／refused 之一。'
export const REPORT_FINISHED_REPORTER_REQUIRED = '上报 failed 必须说明是谁报的：在 reportedBy 里写你的角色名（平台拿不到调用者身份，不替你编）。'
export const REPORT_FINISHED_REDO_PENDING = '本单正在等改稿/复审；请继续改稿并等终审复看，不要上报结束。'

/** §9.42：角色短名（「巳蛇」「墨鳞」）与运行时全名（「巳蛇 · 新闻编辑部」）归一匹配。 */
function actorNameMatchesOf(declared: string, actor: string): boolean {
  const shortOf = (name: string): string => name.trim().split('·')[0]!.trim()
  const a = declared.trim()
  const b = actor.trim()
  return a !== '' && b !== '' && (a === b || shortOf(a) === shortOf(b) || a === shortOf(b) || shortOf(a) === b)
}

/** §9.42：failed 上报按单记谁报过（负责人直报即收口；否则全员报齐才收口）。 */
const failedReporters = new Map<string, readonly string[]>()
function noteFailedReporter(workKey: string, reporter: string): readonly string[] {
  const before = failedReporters.get(workKey) ?? []
  const next = before.includes(reporter) ? before : [...before, reporter]
  failedReporters.set(workKey, next)
  return next
}

/** §102：从 postgen 单号里取群名（`postgen:<群名>@<ISO>`）；不是这一形状就不猜。 */
function postGroupNameOf(workKey: string): string {
  if (!workKey.startsWith('postgen:')) return ''
  const body = workKey.slice('postgen:'.length)
  const at = body.lastIndexOf('@')
  return (at > 0 ? body.slice(0, at) : body).trim()
}

/** §102：平台合成的最后兜底标识（`小道童兜底 · <ISO>`）——只作不可删的单号标识，不能当真实群名。 */
const SYNTHETIC_FALLBACK_ROOM = /^小道童兜底 · \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u
function realRoomNameOf(raw: string): string {
  const name = raw.trim()
  return name !== '' && !SYNTHETIC_FALLBACK_ROOM.test(name) ? name : ''
}

/** §102：按宿主 roomId 取真实群名（读不到／对不上返回空串，不猜）。 */
async function roomNameOfIdOf(roomId: string): Promise<string> {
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
      if (id !== '' && id === roomId) return realRoomNameOf(name)
    }
    return ''
  } catch {
    return ''
  }
}

export type ReportFinishedToolDeps = Readonly<{
  log?: LogFn
  ticketOf?: (ticket: string) => string | undefined
  orders?: typeof runningGroupTaskOrders
  now?: () => number
  /** 兜底用：从群里取最后一版正文原文（逐字）。生产走宿主 room-progress；取不到就 undefined。 */
  lastPostOf?: (roomName: string) => Promise<string | undefined> | string | undefined
  /**
   * 兜底用：取群里**全部真人发言**（从旧到新，原样）。正文取哪一棒由产品侧按交付标记判
   * （2026-12-14 真机：拿最后一条消息当正文，把【标题】的候选推了出去）。取不到就 undefined。
   */
  roomMessagesOf?: (roomName: string) => Promise<readonly string[] | undefined> | readonly string[] | undefined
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
    const resolvedRoom = await rooms.roomIdByName(roomName)
    let roomId: string | null = resolvedRoom.ok ? resolvedRoom.value : null
    /**
     * 群名对不上就**再认一次**（用户 2026-12-14：整只拒的根因之一）：宿主里的群名带秒级时刻，
     * 模型常只给「谁 · 做什么 · 对象」这一段。只按结构认（完全 → 前缀 → 包含），取最长那条，不做内容判断。
     */
    if (roomId === null) {
      const state = await rooms.readState()
      const list = state.ok ? (state.value as { rooms?: unknown } | null)?.rooms : undefined
      if (Array.isArray(list)) {
        const wanted = roomName.trim()
        let best: { id: string; score: number } | undefined
        for (const entry of list) {
          const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
          const name = typeof record.name === 'string' ? record.name.trim() : ''
          const id = typeof record.id === 'string' ? record.id.trim() : ''
          if (name === '' || id === '') continue
          const score = name === wanted ? 3 : name.startsWith(wanted) ? 2 : name.includes(wanted) ? 1 : 0
          if (score > 0 && (best === undefined || score > best.score || (score === best.score && name.length > 0))) best = { id, score }
        }
        roomId = best?.id ?? null
      }
    }
    if (roomId === null) return undefined
    const progress = await rooms.progress(roomId)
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

/**
 * 群里**全部真人发言**（从旧到新，原样）：兜底收口拼稿的唯一材料。
 * 平台只负责取，不解析——哪一棒是正文、哪一棒是标题由产品侧按首行标记判。
 */
async function roomMessagesInGroup(roomName: string): Promise<readonly string[] | undefined> {
  const rooms = groupTaskRooms()
  if (rooms === undefined) return undefined
  try {
    const resolvedRoom = await rooms.roomIdByName(roomName)
    let roomId: string | null = resolvedRoom.ok ? resolvedRoom.value : null
    if (roomId === null) {
      const state = await rooms.readState()
      const list = state.ok ? (state.value as { rooms?: unknown } | null)?.rooms : undefined
      if (Array.isArray(list)) {
        const wanted = roomName.trim()
        let best: { id: string; score: number } | undefined
        for (const entry of list) {
          const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
          const name = typeof record.name === 'string' ? record.name.trim() : ''
          const id = typeof record.id === 'string' ? record.id.trim() : ''
          if (name === '' || id === '') continue
          const score = name === wanted ? 3 : name.startsWith(wanted) ? 2 : name.includes(wanted) ? 1 : 0
          if (score > 0 && (best === undefined || score > best.score || (score === best.score && name.length > 0))) best = { id, score }
        }
        roomId = best?.id ?? null
      }
    }
    if (roomId === null) return undefined
    const progress = await rooms.progress(roomId)
    if (!progress.ok) return undefined
    const texts: string[] = []
    for (const entry of progress.value) {
      for (const row of entry.replies) {
        if (typeof row !== 'object' || row === null) continue
        const record = row as Record<string, unknown>
        // 状态行与用户行不算交付：只认真人（机器人）发的那句话（与既有口径一致）。
        if (typeof record.kind === 'string') continue
        if (typeof record.botId !== 'string' && typeof record.who !== 'string') continue
        const text = typeof record.text === 'string' ? record.text : ''
        if (text.trim() !== '') texts.push(text)
      }
    }
    return texts.length === 0 ? undefined : texts
  } catch {
    return undefined
  }
}

export function createReportFinishedTool(deps: ReportFinishedToolDeps = {}): McpServerTool {
  const log = deps.log
  const ticketOf = deps.ticketOf ?? ((ticket: string) => lookupPostWorkKey(ticket).workKey)
  const ordersOf = deps.orders ?? runningGroupTaskOrders
  const now = deps.now ?? (() => Date.now())
  const fallback = deps.fallback ?? fallbackFinishOf
  const lastPostOf = deps.lastPostOf ?? lastPostInRoom
  const roomMessagesOf = deps.roomMessagesOf ?? roomMessagesInGroup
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
      + '**审核过稿齐就调 report_finished(succeeded) 收成稿（待用户点发送），不要调 publish_channel_post**：成稿不自动发、不推读者通道；发布由用户在列表点「发送」走发布核心。调了它，运行时立刻停轮询、写终态。order 可不传（当前在跑的那一单）。'
      + '**业务侧没上报、这一单在平台查不到时**：带 room 调它＝兜底收口——按群里最后一版稿子补一条记录并收口'
      + '（标「小道童兜底补记（业务侧未上报）」，署名仍是业务线），同一群只补一次。'
      + '若本单正在等改稿/复审（redo-pending），本次上报会被拒收，请继续改稿并等终审复看；不要报结束。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'succeeded／failed／refused 之一' },
        detail: { type: 'string', description: '一句人话结论（为什么结束；驳回／失败时这句就是推给读者的正文）' },
        title: { type: 'string', description: '成品标题（你自己总结好的）；传了就按它发，可选' },
        body: { type: 'string', description: '成品正文（你自己总结好的，逐字）；传了就按它发，不再去记录/群消息里找' },
        room: { type: 'string', description: '当前群名（原样）；按群名定位这一单最准' },
        roomId: { type: 'string', description: '宿主 roomId（知道就传，比群名更确定）' },
        order: { type: 'string', description: '可不传：不传就是当前在跑的那一单' },
        reportedBy: { type: 'string', description: '谁报（你的角色名，可写规范全名如「巳蛇 · 新闻编辑部」或短名「巳蛇」；failed 时必填）。各角色只报自己，不替别人报；平台会把短名/全名归一匹配' }
      },
      required: ['status', 'detail']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { status?: unknown; detail?: unknown; room?: unknown; roomId?: unknown; order?: unknown; title?: unknown; body?: unknown; reportedBy?: unknown }
      const status = typeof input.status === 'string' ? input.status.trim() : ''
      const detail = typeof input.detail === 'string' ? input.detail.trim() : ''
      if (status !== 'succeeded' && status !== 'failed' && status !== 'refused') return fail(REPORT_FINISHED_BAD_STATUS, 'bad-status')
      const roomText = typeof input.room === 'string' ? input.room.trim() : ''
      const roomIdText = typeof input.roomId === 'string' ? input.roomId.trim() : ''
      const orderText = typeof input.order === 'string' ? input.order.trim() : ''
      const reportedBy = typeof input.reportedBy === 'string' ? input.reportedBy.trim() : ''
      // 显式成品：传了就按它发（用户 2026-12-14「自己总结好，发出去就行了」）。
      const explicitTitle = typeof input.title === 'string' ? input.title.trim() : ''
      const explicitBody = typeof input.body === 'string' ? input.body : ''
      const hasExplicit = explicitBody.trim() !== '' || explicitTitle !== ''
      const allLive = ordersOf()
      const roomIdRoom = await roomNameOfIdOf(roomIdText)
      const byRoomText = roomText === '' ? [] : ordersOfRoom(allLive, roomText)
      const byRoomId = roomIdRoom === '' ? [] : ordersOfRoom(allLive, roomIdRoom)
      // 绑定顺序：room → roomId → order。
      const byRoom = byRoomText.length > 0 ? byRoomText : byRoomId
      const hasLocator = roomText !== '' || roomIdText !== '' || orderText !== ''
      /**
       * 尽力而为（用户 2026-12-14「这个工具不能限制那么多啊」）：能定位就收口，缺东西只如实标注，不整只拒。
       * 只有两处仍拒：①一个定位信息都没有（且没有任何显式成品）；②已经收口过。
       */
      // §9.42 原契约优先保留：failed 未声明报告人，先回 reporter-missing（即使也没给定位）。
      // 有定位且 redoPending 成立时，下面的 redo-pending 仍优先（§9.50 同轮误报拦截）。
      if (status === 'failed' && reportedBy === '' && roomText === '' && roomIdText === '' && orderText === '' && !hasExplicit) {
        return fail(REPORT_FINISHED_REPORTER_REQUIRED, 'reporter-missing')
      }
      if (roomText === '' && roomIdText === '' && orderText === '' && !hasExplicit) {
        return fail(REPORT_FINISHED_NO_LOCATOR, 'no-locator')
      }
      const liveOf = (): readonly Readonly<{ workKey: string; actors?: readonly string[]; lead?: string }>[] => {
        if (byRoom.length > 0) return byRoom
        if (orderText !== '') {
          const ticket = ticketOf(orderText) ?? orderText
          const hit = allLive.find((order) => order.workKey === ticket)
          if (hit !== undefined) return [hit]
        }
        // 给了定位却对不上：不瞎绑别的单（§102 roomId/room 不匹配时返回空，转兜底并标不可删）。
        if (hasLocator) return []
        // 没给能认的定位：只有一单在跑就绑定它；多单时取**最近登记**那一单（Map 插入序的最后一条）。
        return allLive.length === 0 ? [] : [allLive[allLive.length - 1]!]
      }
      const live = liveOf()
      /**
       * §9.50：定位到在跑单后、写入任何上报前，先查业务 redoPending（终审「不过」待改稿/复审）。
       * 成立就拒收（成功/失败/驳回都一样）：不写报告、不记报告人、不收口、不推手机。
       */
      if (live.length > 0) {
        const redoWorkKey = live[0]!.workKey
        const redoPending = groupTaskRedoPendingOf(redoWorkKey)
        if (redoPending !== undefined) {
          log?.('post-generation-reported-finished-rejected', { workKey: redoWorkKey, status, reportedBy, redoStep: redoPending.stepIndex })
          return {
            content: [{ type: 'text' as const, text: REPORT_FINISHED_REDO_PENDING }],
            structuredContent: { ok: false, reason: 'redo-pending', order: redoWorkKey, redo: redoPending },
            isError: true
          }
        }
      }
      if (status === 'failed' && reportedBy === '') return fail(REPORT_FINISHED_REPORTER_REQUIRED, 'reporter-missing')
      const detailOut = status === 'failed' && reportedBy !== '' ? `${detail === '' ? '走不下去' : detail}（报告人：${reportedBy}）` : (detail === '' ? '本单结束（没说原因）' : detail)
      /**
       * §102：找到在跑的单就绑定它（显式成品也一样）：显式内容写进上报里，由业务按它发；
       * 没显式内容按记录收口。绑定在跑单＝用它的真实 workKey／群名／roomId，绝不另造合成群记录。
       */
      if (live.length > 0) {
        const workKey = live[0]!.workKey
        if (status === 'failed') {
          const target = allLive.find((order) => order.workKey === workKey) ?? live[0]!
          const actors = target.actors ?? []
          const lead = target.lead ?? ''
          const canonical = actors.find((actor) => actorNameMatchesOf(reportedBy, actor)) ?? reportedBy
          const reported = noteFailedReporter(workKey, canonical)
          const missing = actors.filter((actor) => !reported.includes(actor))
          const leadMatch = lead !== '' && actorNameMatchesOf(reportedBy, lead)
          // §9.42：负责人（第 0 棒执行者/巳蛇）直接报即收口；其它角色要所有实际参与者都报 failed 才收口。
          if (lead !== '' && !leadMatch && actors.length > 0 && missing.length > 0) {
            log?.('post-generation-reported-finished', { source: 'failed-report-pending', status, order: workKey, reportedBy, reported, missing })
            return {
              content: [{ type: 'text' as const, text: `已记录 ${reportedBy} 报告 failed（还缺：${missing.join('、')}）；所有应参与角色都报 failed 或负责人报 failed 才收口。单号：${workKey}` }],
              structuredContent: { ok: true, pending: true, order: workKey, status, reportedBy, reported, missing }
            }
          }
        } else {
          failedReporters.delete(workKey)
        }
        const first = reportGroupTaskFinished(workKey, {
          status: status as ReportedFinishStatus,
          detail: detailOut,
          ...(status === 'failed' ? { reportedBy } : {}),
          ...(hasExplicit ? { post: { title: explicitTitle, body: explicitBody } } : {})
        })
        if (first) failedReporters.delete(workKey)
        log?.('post-generation-reported-finished', { source: 'reported', status, locate: roomText !== '' ? 'room' : roomIdText !== '' ? 'roomId' : orderText !== '' ? 'order' : 'latest-live', bodySource: hasExplicit ? 'explicit' : 'record', ...(reportedBy === '' ? {} : { reportedBy }), after: first ? 'accepted' : 'duplicate' })
        return {
          content: [{ type: 'text' as const, text: `${REPORT_FINISHED_DONE}（${status}），记录会按这条收口。单号：${workKey}` }],
          structuredContent: { ok: true, order: workKey, status, duplicate: !first, ...(reportedBy === '' ? {} : { reportedBy }), ...(hasExplicit ? { bodySource: 'explicit' } : {}) }
        }
      }
      /**
       * §102 没有在跑单：从给的位置或可查工作记录取真实群名（room → order 单号/票据 → 最近 postgen 记录）。
       * 取不到真实群名时，合成名只作最后兜底的不可删标识，并明确标 syntheticGroup。
       */
      const recordRoom = (() => {
        const fromRoom = realRoomNameOf(roomText)
        if (fromRoom !== '') return fromRoom
        if (roomIdRoom !== '') return roomIdRoom
        if (orderText !== '') {
          const fromKey = realRoomNameOf(postGroupNameOf(ticketOf(orderText) ?? orderText))
          if (fromKey !== '') return fromKey
        }
        // 只有完全没给位置时才取最近一条 postgen 记录；给了认不出的位置不猜成别的单。
        if (roomText !== '' || roomIdText !== '' || orderText !== '') return ''
        const latest = getPostLookup()?.recentGroups(1)[0]
        if (latest === undefined) return ''
        return realRoomNameOf(latest.groupName) || realRoomNameOf(postGroupNameOf(latest.workKey))
      })()
      /**
       * 兜底之前先看业务做没做（用户 2026-12-14）：业务已收口／稿已发出／已兜底过 → 什么都不做。
       * 只有「还在跑」或「根本没有记录」才允许接手。
       */
      const state = recordRoom === '' ? 'none' : finishStateOf({ roomName: recordRoom })
      if (state === 'business-done' || state === 'delivered' || state === 'fallback-done') {
        const text = state === 'business-done' ? REPORT_FINISHED_BUSINESS_DONE : state === 'delivered' ? REPORT_FINISHED_ALREADY_DELIVERED : REPORT_FINISHED_FALLBACK_EXISTS
        log?.('post-generation-reported-finished', { source: 'skip', state, room: recordRoom })
        return {
          content: [{ type: 'text' as const, text }],
          structuredContent: { ok: true, skipped: true, state, duplicate: true }
        }
      }
      /**
       * 兜底收口：显式成品 → 直接用；没有就按 记录 → 群消息 的顺序找；都没有也照样收口（标「未取到」）。
       * 只代劳「上报」这一步：不改稿、不换署名，记录仍挂业务线属主。
       */
      let body = explicitBody
      let bodySource: 'explicit' | 'record' | 'group' | 'none' = hasExplicit ? 'explicit' : 'none'
      let groupMessages: readonly string[] | undefined
      if (!hasExplicit && recordRoom !== '') {
        /**
         * 群消息交给产品侧按交付标记取（2026-12-14 真机：这里以前取「最后一条消息」，
         * 正好是【标题】那一棒的候选列表，于是把候选当正文推了出去）。
         */
        groupMessages = await roomMessagesOf(recordRoom)
        if (groupMessages !== undefined && groupMessages.length > 0) {
          bodySource = 'group'
        } else {
          // 取不到整段群消息时退回旧口（单条）：只用来在完全读不到时保住既有行为，不解析。
          const fromRoom = await lastPostOf(recordRoom)
          if (fromRoom !== undefined && fromRoom.trim() !== '') {
            body = fromRoom
            bodySource = 'group'
          }
        }
      }
      const syntheticGroup = recordRoom === ''
      const roomName = syntheticGroup ? `小道童兜底 · ${new Date(now()).toISOString()}` : recordRoom
      const chiefAction = beginChiefWorkLog({
        kind: 'fallbackFinish',
        workKey: `chief:fallback:${roomName}`,
        payload: { roomName },
        ...(log === undefined ? {} : { log })
      })
      const result = fallback({
        roomName,
        ...(syntheticGroup ? { syntheticGroup: true as const } : {}),
        status: status as ReportedFinishStatus,
        detail: detailOut,
        body,
        ...(groupMessages === undefined ? {} : { groupMessages }),
        ...(explicitTitle === '' ? {} : { title: explicitTitle }),
        bodySource,
        reason: state === 'none' ? '无记录（业务侧未上报）' : '业务侧未上报（记录仍在 running）',
        ...(roomIdText === '' ? {} : { roomId: roomIdText }),
        at: now()
      })
      if (!result.ok) {
        chiefAction.fail(result.reason)
        return fail(result.reason === 'not-wired' ? REPORT_FINISHED_NOT_WIRED : `兜底收口没成：${result.reason}`, result.reason)
      }
      chiefAction.finish({ roomName })
      log?.('post-generation-reported-finished', {
        source: 'fallback', status, locate: recordRoom !== '' ? (roomText !== '' ? 'room' : roomIdText !== '' ? 'roomId' : orderText !== '' ? 'order' : 'record') : roomIdText !== '' ? 'roomId' : hasExplicit ? 'explicit' : 'fallback',
        bodySource, order: result.order, duplicate: result.duplicate, ...(reportedBy === '' ? {} : { reportedBy }), ...(syntheticGroup ? { syntheticGroup: true } : {})
      })
      // 上报「成功」却没拼出正文才是「没有推送」；驳回／失败那一句原话本身是要给读者的（照推）。
      const text = result.duplicate
        ? REPORT_FINISHED_ALREADY
        : bodySource === 'none' && status === 'succeeded'
          ? REPORT_FINISHED_FALLBACK_NO_BODY
          : REPORT_FINISHED_FALLBACK_DONE
      return {
        content: [{ type: 'text' as const, text: `${text}单号：${result.order}` }],
        structuredContent: { ok: true, order: result.order, status, fallback: true, duplicate: result.duplicate, bodySource, ...(syntheticGroup ? { syntheticGroup: true } : {}) }
      }
    }
  }
}
