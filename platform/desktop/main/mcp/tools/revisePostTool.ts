/**
 * Owner: platform/desktop/main/composition。
 *
 * `revise_post`：把读者对**已推那篇**的不满意接回**原来那个群**（用户 2026-12-15 拍 A）。
 *
 * ## 只做一件事：把读者原话送进原群，@写手
 *
 * ```
 * ticket → workKey → 记录 detailRef 里的 roomId → 把 feedback **原样**发进那个群，@写手完整显示名
 * ```
 * 不新建群、不新起一单、不换写手与审稿；也不自己去写「第 N 版」、不自己推送——
 * 那一版与那条推送是生成流程走完自己的结果（本工具不改它、不能替它写假版本）。
 *
 * ## 四条边界
 *
 * ```
 * ① 逐字：feedback 一字不改、不摘要、不截断（零处理原则）。
 * ② 不猜：没有 ticket 也没有「最近一单」/ 记录里没有 roomId / 找不到写手 → 如实回原因，**不发**。
 * ③ 不造：群已不在时**不偷偷新建群**，回「原群不在了，要续改得新开一单」，由主理人决定。
 * ④ 不动老路径：generate_post、生成流程、看门狗、殿上显示、推送规则一行不改；本模块只新增。
 * ```
 */
import type { McpServerTool } from '../../../../mcp/server'
import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames'
import { groupTaskRooms } from '@platform/ai/agent/frameworks/dsh/bypassEmbedGroupTaskRooms'
import { postReviseRunnerOf, postRevisionTargetOf, recordPostRevisionChannel } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'
import { soleInFlightChannelTurn } from '../../../../channels/currentChannelTurn'
import { lookupPostWorkKey } from './generatePostTool'
import { ambiguousPostReplyOf, postLookupCandidateViewsOf } from '../../composition/postLookupAmbiguity'

/** 这一单的「回原群改稿」所需事实（产品侧投影：从 mi_work_log 那条记录的 detailRef 取）。 */
export type PostRevisionTarget = Readonly<{
  roomId: string
  /** 群名（人话；不上屏内部 id）。 */
  roomName?: string
  /** 写手完整显示名（宿主认的 @ 写法就用它）。 */
  writerName: string
  /** 审稿人完整显示名（写手交回后平台叫醒它；取不到就不写 @）。 */
  reviewerName?: string
}>

export const REVISE_NOT_FOUND = '找不到你指的是哪一单，再说一句是哪篇（或给我单号）。'
export const REVISE_ROOM_GONE = '那一单的群已经不在了，要续改得新开一单：我会带上上一版稿和你的原话重新开一单，记录里写明「续改」。'
export const REVISE_NO_WRITER = '这一单的记录里没有写手，找不到该让谁改，先不发了。'

export type RevisePostToolDeps = Readonly<{
  /** 用例注入：默认按票据查，没给票据就用最近一单。 */
  workKeyOf?: (ticket: string) => string | undefined
  /** 用例注入：默认走 lookupPostWorkKey（内存票据 → 单号 → 群名匹配）。 */
  resolve?: (ticket: string) => { workKey?: string; candidates?: readonly { workKey: string; groupName: string }[] }
  /** 用例注入：默认读产品注册的改稿目标投影。 */
  targetOf?: (workKey: string) => PostRevisionTarget | undefined
  /** 用例注入：默认走宿主的群消息口。 */
  postToRoom?: (input: Readonly<{ roomId: string; text: string }>) => Promise<Readonly<{ ok: boolean; reason?: string }>>
  /** 用例注入：默认取平台注册的续单运行时。 */
  reviseRunner?: import('@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner').PostReviseRunner
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

/**
 * 发给群里的那一条：读者原话逐字 + 告诉写手**这次怎么交**（2026-12-15 真机：墨鳞改完直接贴在群里、
 * 没走标记也没叫审稿，读者那边什么都收不到）。
 *
 * 三件必须写清：旧单已收口（submit_delivery 会拒，不用调）、改完按【正文】/【标题】标记发在群里、
 * @审稿人（巳蛇）请它审。平台随后还会再兜底叫一次审稿（`wakeReviewer`），不靠写手自己想起来。
 */
export function reviseMessageOf(input: Readonly<{ feedback: string }>): string {
  // 用户 2026-12-15：不要默认 @ 写手——写手不是调度；把原话交给群里的小道童一卦，由它安排谁改、谁审。
  return `@${CHIEF_NAME} 读者对刚推出去那篇不满意，原话如下，请安排改稿与审稿：\n${input.feedback}`
}

export function createRevisePostTool(deps: RevisePostToolDeps = {}): McpServerTool {
    // 注入了 workKeyOf 的用例沿用旧口；否则走 lookupPostWorkKey（内存票据 → 单号 → 群名）。
  const resolve = deps.resolve ?? ((ticket: string) => {
    const fromInjected = deps.workKeyOf?.(ticket)
    return fromInjected === undefined ? lookupPostWorkKey(ticket) : { workKey: fromInjected }
  })
  const workKeyOf = deps.workKeyOf ?? ((ticket: string): string | undefined => resolve(ticket).workKey)
  const targetOf = deps.targetOf ?? ((workKey: string): PostRevisionTarget | undefined => postRevisionTargetOf(workKey))
  const postToRoom = deps.postToRoom ?? (async ({ roomId, text }) => {
    const rooms = groupTaskRooms()
    if (rooms === undefined) return { ok: false, reason: 'rooms-client-missing' }
    const posted = await rooms.postMessage({ sessionId: roomId, text })
    return posted.ok ? { ok: true } : { ok: false, reason: posted.reason }
  })

  const reply = (text: string, structured: Record<string, unknown>, isError = false) => ({
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text' as const, text }],
    structuredContent: structured
  })

  return {
    name: 'revise_post',
    description:
      '让写手改**已经推给读者的那一篇**（续单）：把读者这一轮的原话**逐字**发进原来那个群、@写手，'
      + '不新建群、不新起一单、不换人。读者说「不满意 / 第二段数字不对 / 换个角度」时用它；'
      + 'feedback 必须是读者原话，不许你自己总结。找不到这一单、或那个群已经不在了，就照实说，不要硬发。',
    inputSchema: {
      type: 'object',
      properties: {
        ticket: { type: 'string', description: 'generate_post 受理时给的票据（或这一单的单号）；不传就按最近一单' },
        feedback: { type: 'string', description: '读者这一轮的原话，逐字传：不摘要、不删减、不替它改写成要求' }
      },
      required: ['feedback'],
      additionalProperties: false
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { ticket?: unknown; feedback?: unknown }
      const ticket = typeof input.ticket === 'string' ? input.ticket.trim() : ''
      const feedback = typeof input.feedback === 'string' ? input.feedback : ''
      if (feedback.trim() === '') {
        deps.log?.('post-revise-refused', { reason: 'feedback-missing' })
        return reply('读者没说要改哪儿，先把他的话原样发我。', { state: 'refused', reason: 'feedback-missing' }, true)
      }
      const resolution = resolve(ticket)
      if (resolution.candidates !== undefined && resolution.candidates.length > 0) {
        deps.log?.('post-revise-ambiguous', { count: resolution.candidates.length })
        return reply(ambiguousPostReplyOf(resolution.candidates), {
          found: false,
          state: 'ambiguous',
          candidates: postLookupCandidateViewsOf(resolution.candidates)
        }, true)
      }
      const workKey = resolution.workKey
      if (workKey === undefined) {
        deps.log?.('post-revise-not-found', { hasTicket: ticket !== '' })
        return reply(REVISE_NOT_FOUND, { state: 'not-found', found: false }, true)
      }
      const target = targetOf(workKey)
      if (target === undefined) {
        // 记录在、但没有 roomId → 那是「群不在了」，不是「查不到这一单」。
        deps.log?.('post-revise-room-gone', { hasTicket: ticket !== '' })
        return reply(REVISE_ROOM_GONE, { state: 'room-gone', found: true }, true)
      }
      if (target.roomId.trim() === '') {
        deps.log?.('post-revise-room-gone', { hasTicket: ticket !== '' })
        return reply(REVISE_ROOM_GONE, { state: 'room-gone', found: true }, true)
      }
      if (target.writerName.trim() === '') {
        deps.log?.('post-revise-refused', { reason: 'writer-missing' })
        return reply(REVISE_NO_WRITER, { state: 'refused', reason: 'writer-missing' }, true)
      }
      const text = reviseMessageOf({ feedback })
      const posted = await postToRoom({ roomId: target.roomId, text })
      if (!posted.ok) {
        deps.log?.('post-revise-send-failed', { reason: posted.reason ?? 'post-failed' })
        return reply(
          `没能把话发进原来那个群（${posted.reason ?? '发送失败'}），这次没有改成，稍后可以再试一次。`,
          { state: 'send-failed', reason: posted.reason ?? 'post-failed' },
          true
        )
      }
      /**
       * 记下这一单的频道会话（2026-12-15 拍 C）：改版审过之后要让祖师爷发回**这条频道会话**。
       * 只在这一刻拿得到（频道回合还开着）；拿不到就如实不记，之后 publish_revision 会回「没记频道」。
       */
      const turn = soleInFlightChannelTurn()
      if (turn === null) deps.log?.('post-revise-channel-missing', { workKey })
      else deps.log?.('post-revise-channel-recorded', { workKey, recorded: recordPostRevisionChannel(workKey, { conversationKey: turn.conversationKey }) })
      deps.log?.('post-revise-sent', { hasRoomName: (target.roomName ?? '') !== '' })
      /**
       * 受理即返回（与 generate_post 同款）：续单那段在后台盯群、等到审稿结论后写第 N+1 版。
       * 没接线就如实说「只发了话」，不假装会改。
       */
      const runner = deps.reviseRunner ?? postReviseRunnerOf()
      if (runner === undefined) {
        return reply(
          '已经把你这轮的话原样发进原来那个群、@写手了；但续单运行时段没接线，改完不会自动收口。',
          { state: 'sent', found: true, runner: 'not-wired' }
        )
      }
      void runner({ workKey, feedback }).then((outcome) => {
        deps.log?.(outcome.ok ? 'post-revise-version-written' : 'post-revise-not-completed', {
          version: outcome.ok ? outcome.version : undefined,
          detail: outcome.ok ? undefined : outcome.detail
        })
      }).catch((error: unknown) => {
        deps.log?.('post-revise-runner-failed', { message: error instanceof Error ? error.message : String(error) })
      })
      return reply(
        '已经把你这轮的话原样发进原来那个群，@写手改；改完审稿过会再推你一条（标「改版 · 第 N 版」），不新开一单。',
        { state: 'sent', found: true, runner: 'started' }
      )
    }
  }
}
