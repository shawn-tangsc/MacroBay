import type { ChannelPayloadCipher } from '../secrets/channels/channelCredentialContracts'
import type { ChannelExecutionClaim, ChannelInboundPayload } from './ChannelInboundContracts'
import { ChannelInboundRepository } from './ChannelInboundRepository'
import type { ChannelInboundService } from './ChannelInboundService'
import { ChannelDeliveryService } from './ChannelDeliveryService'
import type { ChannelDispatchRunRepository } from './ChannelDispatchRunRepository'
import {
  isCancellationError,
  writeChannelDispatchWorkLog,
  writeChannelDispatchWorkLogTerminal,
  type ChannelDispatchWorkLogPort
} from './channelDispatchWorkLogPort'
import { attachChannelTurnMaterial, beginChannelTurn, endChannelTurn, type ChannelTurnMaterial } from './currentChannelTurn'
import { rememberInboundAttachmentRefs } from './channelAttachmentRefs'

type Timer = ReturnType<typeof setInterval>

/**
 * 助手那一轮跑不起来的原因，必须可分辨：用户 2026-11-04 连收四句「处理失败，请稍后重试。」，
 * 而库里只有 `status=failed`，真正的原因（会话不属于新助手）从头到尾没留下。
 */
export type DispatchFailureReason =
  | 'dispatch-session-agent-mismatch'
  | 'dispatch-session-missing'
  | 'dispatch-model-missing'
  | 'dispatch-quota-exhausted'
  | 'dispatch-network-unavailable'
  | 'dispatch-payload-invalid'
  | 'dispatch-conversation-unbound'
  /** 外接应答源（旁路 DSH）的五种失败：分开落库、分开对读者说，不折成一种。 */
  | 'dispatch-dsbot-child-not-running'
  | 'dispatch-dsbot-auth-rejected'
  | 'dispatch-dsbot-bot-missing'
  | 'dispatch-dsbot-timeout'
  | 'dispatch-dsbot-send-failed'
  | 'dispatch-dsbot-not-allowed'
  | 'dispatch-dsbot-tools-unrestricted'
  | 'dispatch-failed-unknown'

/** 旁路端口回报的失败类型（与 `DispatchFailureReason` 一一对应，映射只此一处）。 */
export type ChannelAnswerFailureKind =
  | 'child-not-running'
  | 'auth-rejected'
  | 'bot-missing'
  | 'timeout'
  | 'send-failed'
  /** 这个聊天没配对（白名单里没有它）：不回应内容，只留痕。 */
  | 'not-allowed'
  /** 这条频道没开「允许执行」，而 bot 的工具没受限：拒绝，别把命令执行接到公网入口上。 */
  | 'tools-unrestricted'

const DS_BOT_FAILURE_REASON: Record<ChannelAnswerFailureKind, DispatchFailureReason> = {
  'child-not-running': 'dispatch-dsbot-child-not-running',
  'auth-rejected': 'dispatch-dsbot-auth-rejected',
  'bot-missing': 'dispatch-dsbot-bot-missing',
  timeout: 'dispatch-dsbot-timeout',
  'send-failed': 'dispatch-dsbot-send-failed',
  'not-allowed': 'dispatch-dsbot-not-allowed',
  'tools-unrestricted': 'dispatch-dsbot-tools-unrestricted'
}

/**
 * 这一轮的答案从哪来。
 *
 * 命中时**不走本地 agent 运行时**，把问题交给外接应答源（旁路的 DSH bot）；拿回文本就照原路
 * 投递（同一条 `inbound-reply`、同一份 run 记录，所以重试与去重语义不变），拿回具名失败就
 * 落进同一份 dispatch 原因并给读者一句对应的话。
 *
 * 由注入方决定「哪些频道走它」（当前是 DSH 框架提供的应答源）；这里不认识任何产品 id。
 */
export type ChannelAnswerOutcome =
  | { ok: true; text: string }
  | { ok: false; kind: ChannelAnswerFailureKind; detail?: string }

/** 交给外接应答源时用的路由（由注入方决定，这里只执行）。 */
/**
 * 「这条回复为什么没解析到来源」（2026-12-10）：三件事必须分开，否则日志只会说「查不到」。
 * - `push-record`：按推送记录查到了，归属到那个角色；
 * - `not-recorded`：这一类消息我们**压根不记**上游 id（普通回答、成稿直投）——预期内；
 * - `missing`：连被引用那条是谁发的都拿不到，判不了归属——这才是真缺口。
 */
export type ReplyLookup = 'push-record' | 'not-recorded' | 'missing'

export type ReplyContextResult = Readonly<{
  kind: 'resolved' | 'unresolved'
  text: string
  lookup: ReplyLookup
  /** 这一轮模型输入里到底有没有被引用那条的正文：查不到来源时决定读者问的是不是「空引用」。 */
  hasQuotedText?: boolean
  /**
   * 这段被引用原文本身（2026-12-11）：派活时要当素材交给下游角色。
   * 数据只在这一轮出现过一次，所以要在问答案之前登记到在飞记录上，`ask_bot` 才取得到。
   */
  material?: ChannelTurnMaterial
}>

export type ChannelAnswerPlan = Readonly<{
  conversationKey: string
  botName?: string
  /** 这条频道是否允许驱动能执行命令/写文件的 bot（默认 false，由路由表决定）。 */
  execAllowed: boolean
}>

export type ChannelAnswerSource = {
  /**
   * 判据需要 `conversationHash`（按聊天派生的稳定键）：会话键**只用它**，
   * 不用 channelId——否则同频道的私聊与群聊会共用一条 bot 会话。
   */
  plan: (input: { channelId: string; agentId: string; conversationHash: string }) => ChannelAnswerPlan
  answer: (input: {
    channelId: string
    conversationKey: string
    botName?: string
    execAllowed: boolean
    text: string
    /** 读者气泡上的文字（只在带附件等场景由协调器算出）；应答源可忽略。 */
    displayText?: string
    /** 幂等键（= dispatchId）：同一条入站重投递不会变成两次提问。 */
    requestId: string
  }) => Promise<ChannelAnswerOutcome>
}

/** 把运行时抛出的错误归到闭集：先看最具体的，最后才是兜底（并标明是兜底）。 */
export function classifyDispatchFailure(error: unknown): DispatchFailureReason {
  const text = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ''}` : String(error)
  if (/does not belong to agent|不属于这个助手/i.test(text)) return 'dispatch-session-agent-mismatch'
  if (/Session .* was not found|会话.*(不存在|找不到)/i.test(text)) return 'dispatch-session-missing'
  if (/quota|额度|budget|insufficient/i.test(text)) return 'dispatch-quota-exhausted'
  if (/model|模型/i.test(text)) return 'dispatch-model-missing'
  if (/workspace|工作目录|工作区/i.test(text)) return 'dispatch-model-missing'
  if (/fetch|network|ECONN|ENOTFOUND|timeout|timed out|网络/i.test(text)) return 'dispatch-network-unavailable'
  if (/payload|decrypt|ciphertext|解密/i.test(text)) return 'dispatch-payload-invalid'
  return 'dispatch-failed-unknown'
}

// The sole main-process bridge from durable inbound ownership to Agent execution and delivery.
export class ChannelInboundExecutionCoordinator {
  constructor(private readonly deps: {
    inbound: ChannelInboundRepository
    delivery: ChannelDeliveryService
    cipher: ChannelPayloadCipher
    /** 外接应答源（旁路 DSH）：频道这一轮的答案只从这里来。 */
    answerSource: ChannelAnswerSource
    /**
     * 手机「回复某条推送」：把「他在回哪一条、原文是什么」作为事实加进这一轮模型输入。
     * **不换路由**——怎么处理由默认角色判断（用户 2026-12-06）。返回 null = 没有可加的上下文。
     */
    replyContext?: (input: {
      channelId: string
      replyToProviderMessageId: string
      replyToProviderText?: string
      /** 被引用那条是不是本 bot 发的：装配层据此分清「预期查不到」与「真缺口」。 */
      replyToFromBot?: boolean
    }) => Promise<ReplyContextResult> | ReplyContextResult
    /** 回复关联的审计：解析到 / 解析不到各一条，不许静默。 */
    onReplyTarget?: (event:
      | { kind: 'resolved'; replyToProviderMessageId: string; lookup: ReplyLookup; hasQuotedText: boolean }
      | { kind: 'unresolved'; replyToProviderMessageId: string; lookup: ReplyLookup; hasQuotedText: boolean }
      /** 每次入站都会回调一条：没有 replyTo 也要说一声，否则「为什么没解析」永远查不出。 */
      | { kind: 'no-reply-to' }) => void
    /** 诊断出口（可选）：入站到投递之间每一处「不走了」都要留一行，不许静默。 */
    log?: (event: string, fields?: Record<string, unknown>) => void
    runs?: ChannelDispatchRunRepository
    /** 频道应答的统一工作记录端口（缺省不写；写失败只记日志、不影响回复）。 */
    workLog?: ChannelDispatchWorkLogPort
    /** 失败原因码闭集之一；界面据此说人话。`dispatch-failed-unknown` 是**兜底**，不是解释。 */
    failureText?: (kind: 'run-failed' | 'run-interrupted', reason?: DispatchFailureReason) => string | Promise<string>
    /**
     * 只带附件、没有配文的消息：读者气泡里的那一句（`displayText`）与**模型**这一轮拿到的内容（`text`）。
     *
     * 为什么要它：这一轮原来是**空回合**——助手什么都没拿到，聊天里也看不出「收到过」，
     * 读者分不清「没发」「发了没处理」。两半必须分开：气泡里只描述发生了什么（不替读者表态），
     * 「只拿到引用、没有画面」这条约束进 `text`（模型），归注入方按读者语言写。
     */
    attachmentsOnlyTurn?: (attachments: ChannelInboundPayload['attachments']) =>
      { text: string; displayText: string } | Promise<{ text: string; displayText: string }>
    /**
     * 带配文 + 附件（用户 2026-12-14 真机）：气泡仍是读者原话，**模型那一轮**追加附件引用行。
     * 文本归注入方按读者语言写；这里只管「有附件时调用、没附件时逐字不动」。
     */
    attachmentsWithTextTurn?: (text: string, attachments: ChannelInboundPayload['attachments']) =>
      { text: string; displayText: string } | Promise<{ text: string; displayText: string }>
    now?: () => Date
    leaseMs?: number
    setInterval?: (callback: () => void, intervalMs: number) => Timer
    clearInterval?: (timer: Timer) => void
  }) {}

  /** 每个对话一条串行队列：上一轮没结束时又来消息，排队而不是并发各跑一遍（并发会重复耗额度）。 */
  private readonly conversationQueues = new Map<string, Promise<unknown>>()

  async execute(claim: ChannelExecutionClaim): Promise<'completed' | 'failed' | 'deferred'> {
    const conversationId = this.conversationOf(claim)
    const previous = this.conversationQueues.get(conversationId) ?? Promise.resolve()
    const next = previous.then(() => this.executeSerial(claim), () => this.executeSerial(claim))
    this.conversationQueues.set(conversationId, next.then(() => undefined, () => undefined))
    try {
      return await next
    } finally {
      if (this.conversationQueues.get(conversationId) === next) this.conversationQueues.delete(conversationId)
    }
  }

  /** 队列键：优先用运行台账里的对话 id（admit 之前就要拿到，所以先查台账/工单）。 */
  private conversationOf(claim: ChannelExecutionClaim): string {
    const run = this.deps.runs?.get(claim.dispatchId)
    if (run?.conversationId) return run.conversationId
    // 台账还没写时按工单反查；两者都拿不到就退回 dispatch id（最坏只是少一次合并，不会并发失控）。
    const lookup = this.deps.inbound.dispatchConversationId
    const found = typeof lookup === 'function' ? lookup.call(this.deps.inbound, claim.dispatchId) : null
    return found ?? claim.dispatchId
  }

  private async executeSerial(claim: ChannelExecutionClaim): Promise<'completed' | 'failed' | 'deferred'> {
    const admitted = this.deps.inbound.admitDispatch(claim, this.now())
    if (!admitted) {
      // 静默 deferred 是查不出丢件的那一类：谁没被受理、为什么没被受理，必须有一行。
      this.deps.log?.('channel.dispatch.deferred', { dispatchId: claim.dispatchId, reason: 'admit-null' })
      return 'deferred'
    }
    let owner = claim
    let renewalFailed = false
    const heartbeat = this.startHeartbeat(() => {
      try {
        const renewed = this.deps.inbound.renewDispatchLease(owner, this.now(), this.leaseMs())
        if (!renewed) { renewalFailed = true; return }
        owner = renewed
      } catch {
        renewalFailed = true
      }
    })
    let workLogStarted = false
    const finishWorkLog = (event: 'finish' | 'fail' | 'stop', reason?: string, detail?: string): void => {
      if (!workLogStarted) return
      workLogStarted = false
      writeChannelDispatchWorkLogTerminal(this.deps.workLog, owner.dispatchId, event, reason, detail, this.deps.log)
    }
    try {
      const binding = this.deps.inbound.getConversationBinding({ claim: owner, conversationId: admitted.conversationId, now: this.now() })
      if (!binding) {
        this.deps.runs?.fail(owner.dispatchId, 'failed', this.now(), { code: 'dispatch-conversation-unbound' })
        return this.finalize(owner, 'failed')
      }

      const existing = this.deps.runs?.get(owner.dispatchId) ?? null
      if (existing?.status === 'started') {
        this.deps.runs?.fail(owner.dispatchId, 'interrupted', this.now())
        const notice = await this.deliverFailure(owner, admitted.conversationId, binding.agentId, 'run-interrupted')
        writeChannelDispatchWorkLog(this.deps.workLog, (port) => { port.stop(owner.dispatchId, 'dispatch-interrupted', notice) }, { dispatchId: owner.dispatchId, event: 'stop' }, this.deps.log)
        return this.finalize(owner, 'failed')
      }
      if (existing?.status === 'completed') {
        return this.deliverStoredResult(owner, admitted.conversationId, binding.agentId)
      }
      if (existing?.status === 'failed' || existing?.status === 'interrupted') {
        return this.finalize(owner, 'failed')
      }
      if (this.deps.runs && !this.deps.runs.start({
        dispatchId: owner.dispatchId,
        channelId: owner.channelId,
        workItemId: owner.workItemId,
        conversationId: admitted.conversationId,
        now: this.now()
      })) {
        return 'deferred'
      }
      // 新应答开始：统一工作记录一条（start → 终态）；写失败只记日志，不挡频道回复。
      workLogStarted = true
      writeChannelDispatchWorkLog(this.deps.workLog, (port) => { port.begin(owner.dispatchId) }, { dispatchId: owner.dispatchId, event: 'begin' }, this.deps.log)

      const payload = await this.decrypt(admitted)
      // 附件引用登记：读图工具按 ref 来找 capture/fileRef（字节在内容寻址 store 里，这里只存引用）。
      rememberInboundAttachmentRefs(payload.attachments ?? [])
      const turn = await this.turnInput(payload)
      // 「他在回哪条推送」只作为事实进模型输入，不决定谁答、也不决定答不答。
      const replyTo = payload.replyToProviderMessageId
      let replyBlock: string | undefined
      /** 这一轮读者引用的是哪条推送的内容（下面登记到在飞记录，ask_bot 取它拼素材）。 */
      let replyMaterial: ChannelTurnMaterial | undefined
      if (replyTo === undefined) {
        // 入站诊断：这一条**不是**回复，或 Telegram 没给 reply_to——两种都记一条，便于下次对账。
        this.deps.onReplyTarget?.({ kind: 'no-reply-to' })
      } else if (this.deps.replyContext !== undefined) {
        const context = await this.deps.replyContext({
          channelId: owner.channelId,
          replyToProviderMessageId: replyTo,
          ...(payload.replyToProviderText === undefined ? {} : { replyToProviderText: payload.replyToProviderText }),
          ...(payload.replyToFromBot === undefined ? {} : { replyToFromBot: payload.replyToFromBot })
        })
        replyMaterial = context.material
        replyBlock = context.text
        this.deps.onReplyTarget?.({
          kind: context.kind,
          replyToProviderMessageId: replyTo,
          lookup: context.lookup,
          hasQuotedText: context.hasQuotedText === true
        })
      }
      const modelText = replyBlock === undefined ? turn.text : `${turn.text}\n\n${replyBlock}`

      // 只有这一条答案来源：不问本地 agent，答案由旁路的 bot 给。
      // **其余语义不动**：仍然落同一条 run、走同一条 `inbound-reply` 投递、共用重试与去重。
      const plan = this.deps.answerSource.plan({
        channelId: owner.channelId,
        agentId: binding.agentId,
        conversationHash: binding.conversationHash
      })
      // 在飞登记：`ask_bot` 这类「在一轮里再派一件」的工具要在被调用那一刻拿到 origin
      // （哪条频道会话），否则结果晚了只能按 sessionId 反查，多聊天时必然歧义。
      beginChannelTurn({ dispatchId: owner.dispatchId, conversationKey: plan.conversationKey, sessionId: binding.sessionId, now: this.now().getTime() })
      // 素材必须在**问答案之前**落到在飞记录上（`ask_bot` 是在那一轮里被调用的，读的就是这份登记）；
      // 顺序不能反：先 begin 再 attach，反了会因「没有这一条在飞记录」被静默丢掉。
      if (replyMaterial !== undefined) attachChannelTurnMaterial(owner.dispatchId, replyMaterial)
      let external: ChannelAnswerOutcome
      try {
        external = await this.deps.answerSource.answer({
          channelId: owner.channelId,
          conversationKey: plan.conversationKey,
          ...(plan.botName === undefined ? {} : { botName: plan.botName }),
          execAllowed: plan.execAllowed,
          text: modelText,
          ...(turn.displayText === undefined ? {} : { displayText: turn.displayText }),
          requestId: owner.dispatchId
        })
      } finally {
        endChannelTurn(owner.dispatchId)
      }
      if (!external.ok) {
        const reason = DS_BOT_FAILURE_REASON[external.kind]
        this.deps.runs?.fail(owner.dispatchId, 'failed', this.now(), {
          code: reason,
          ...(external.detail === undefined ? {} : { detail: external.detail })
        })
        const notice = await this.deliverFailure(owner, admitted.conversationId, binding.agentId, 'run-failed', reason)
        finishWorkLog('fail', reason, notice)
        return this.finalize(owner, 'failed')
      }

      const answerText = external.text
      if (this.deps.runs) {
        const encrypted = await this.deps.cipher.encrypt(owner.channelId, new TextEncoder().encode(answerText))
        this.deps.runs.complete({
          dispatchId: owner.dispatchId,
          channelId: owner.channelId,
          conversationId: admitted.conversationId,
          textCiphertext: encrypted.ciphertext,
          textKeyRef: encrypted.keyRef,
          textKeyRevision: encrypted.keyRevision,
          now: this.now()
        })
      }
      if (renewalFailed) return 'deferred'
      if (answerText.trim() === '') {
        // 外部应答源成功但一个字的正文都没有：这是「读者什么都收不到」最常见的一种，
        // 而且投递层会按空输出跳过（不报错）。在这里点名，别让它只剩一行 skipped。
        this.deps.log?.('channel.inbound-empty-answer', {
          dispatchId: owner.dispatchId,
          source: 'dsbot',
          replyToProviderMessageId: replyTo ?? null
        })
      }
      const status = await this.deliverFinal(owner, admitted.conversationId, binding.agentId, answerText)
      if (this.deps.runs && status === 'delivered') this.deps.runs.markResult(owner.dispatchId, 'delivered', this.now())
      if (renewalFailed || status === 'unknown-after-send') return 'deferred'
      if (status === 'delivered') finishWorkLog('finish')
      else finishWorkLog('fail', 'dispatch-delivery-failed')
      return this.finalize(owner, status === 'delivered' ? 'completed' : 'failed')
    } catch (error) {
      if (!renewalFailed) {
        const reason = classifyDispatchFailure(error)
        this.deps.runs?.fail(owner.dispatchId, 'failed', this.now(), {
          code: reason,
          detail: error instanceof Error ? error.message : String(error)
        })
        const binding = this.deps.inbound.getConversationBinding({ claim: owner, conversationId: admitted.conversationId, now: this.now() })
        const notice = binding
          ? await this.deliverFailure(owner, admitted.conversationId, binding.agentId, 'run-failed', reason)
          : undefined
        if (isCancellationError(error)) finishWorkLog('stop', 'cancelled', notice)
        else finishWorkLog('fail', reason, notice)
      }
      return renewalFailed ? 'deferred' : this.finalize(owner, 'failed')
    } finally {
      this.stopHeartbeat(heartbeat)
    }
  }

  async executeInitial(inbound: Pick<ChannelInboundService, 'takeInitialExecutionClaim'>, dispatchId: string): Promise<'completed' | 'failed' | 'deferred'> {
    const claim = inbound.takeInitialExecutionClaim(dispatchId)
    return claim ? this.execute(claim) : 'deferred'
  }

  async executeRecovery(claims: readonly ChannelExecutionClaim[]): Promise<Array<'completed' | 'failed' | 'deferred'>> {
    return Promise.all(claims.map((claim) => this.execute(claim)))
  }

  private finalize(claim: ChannelExecutionClaim, status: 'completed' | 'failed'): 'completed' | 'failed' | 'deferred' {
    return this.deps.inbound.finalizeDispatch(claim, status, this.now()) ? status : 'deferred'
  }

  /**
   * 交给助手的那一轮文本。
   *
   * 只带附件、没有配文的消息**不能变成空回合**：空回合在聊天里跟「消息没收到」一模一样，
   * 助手也拿不到任何可引用的东西——读者分不清「没发」「发了没处理」。所以这种消息给一句说明
   * （由注入方按读者语言写，带上每条附件的稳定引用），助手能回一句「收到图片」，界面上也看得出
   * 这一轮存在。有配文时逐字照旧（不追加附件说明，否则每一轮历史消息都会变样）；
   * 既没文字也没附件时保持原样——那种消息本来就没有内容可转述。
   */
  private async turnInput(payload: ChannelInboundPayload): Promise<{ text: string; displayText?: string }> {
    if (payload.text !== null && payload.text.trim().length > 0) {
      // 没附件：逐字照旧（连 displayText 都不给，老行为不许变）。
      const attachments = payload.attachments ?? []
      if (attachments.length === 0) return { text: payload.text }
      const composed = await this.deps.attachmentsWithTextTurn?.(payload.text, attachments)
      if (composed !== undefined) return composed
      // 没装文案端口时退成数据行（与只带附件那条同一套 ref 格式，不写硬编码人话）。
      return {
        text: [
          payload.text,
          ...attachments.map((attachment) => `${attachment.kind} ${attachment.mimeType} ref=${attachment.stableRef}`)
        ].join('\n'),
        displayText: payload.text
      }
    }
    if ((payload.attachments ?? []).length === 0) return { text: payload.text ?? '' }
    // 两半分开：气泡只放读者那句话，模型额外拿到「只有引用、没有画面」的约束。
    const composed = await this.deps.attachmentsOnlyTurn?.(payload.attachments)
    if (composed !== undefined) return composed
    // 没装文案端口时退成**数据行**：这里不写硬编码人话（可见文案归注入方）。
    return {
      text: payload.attachments
        .map((attachment) => `${attachment.kind} ${attachment.mimeType} ref=${attachment.stableRef}`)
        .join('\n')
    }
  }

  private async decrypt(admission: { channelId: string; ciphertext: Uint8Array; keyRef: string; keyRevision: number }): Promise<ChannelInboundPayload> {
    const plaintext = await this.deps.cipher.decrypt(admission)
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as ChannelInboundPayload
    if (!parsed || typeof parsed !== 'object' || (parsed.text !== null && typeof parsed.text !== 'string')) throw new Error('Channel inbound payload is invalid.')
    return parsed
  }

  private async deliverFailure(
    claim: ChannelExecutionClaim,
    conversationId: string,
    agentId: string,
    kind: 'run-failed' | 'run-interrupted',
    reason?: DispatchFailureReason
  ): Promise<string | undefined> {
    if (!this.deps.failureText) return undefined
    try {
      const text = await this.deps.failureText(kind, reason)
      if (!text.trim()) return undefined
      await this.deps.delivery.deliverStreamFinal({
        channelId: claim.channelId, agentId, conversationId, source: 'inbound-reply',
        sourceId: claim.dispatchId, executionClaim: claim, text
      }, [text])
      return text
    } catch { /* Best-effort user notice; the failed run is still finalized. */ return undefined }
  }

  private async deliverStoredResult(claim: ChannelExecutionClaim, conversationId: string, agentId: string): Promise<'completed' | 'failed' | 'deferred'> {
    const result = this.deps.runs?.getResult(claim.dispatchId) ?? null
    if (!result) return this.finalize(claim, 'failed')
    const plaintext = await this.deps.cipher.decrypt({
      channelId: claim.channelId,
      ciphertext: result.textCiphertext,
      keyRef: result.textKeyRef,
      keyRevision: result.textKeyRevision
    })
    const text = new TextDecoder().decode(plaintext)
    const status = (await this.deps.delivery.deliverStreamFinal({
      channelId: claim.channelId, agentId, conversationId, source: 'inbound-reply', sourceId: claim.dispatchId, executionClaim: claim, text
    }, [text])).status
    if (status === 'delivered') this.deps.runs?.markResult(claim.dispatchId, 'delivered', this.now())
    return this.finalize(claim, status === 'delivered' ? 'completed' : 'failed')
  }

  private async deliverFinal(claim: ChannelExecutionClaim, conversationId: string, agentId: string, text: string) {
    return (await this.deps.delivery.deliverStreamFinal({
      channelId: claim.channelId, agentId, conversationId, source: 'inbound-reply', sourceId: claim.dispatchId, executionClaim: claim, text
    }, [text])).status
  }

  private startHeartbeat(renew: () => void): Timer {
    const interval = Math.max(1_000, Math.floor(this.leaseMs() / 3))
    return (this.deps.setInterval ?? setInterval)(renew, interval)
  }

  private stopHeartbeat(timer: Timer): void { (this.deps.clearInterval ?? clearInterval)(timer) }
  private leaseMs(): number { return this.deps.leaseMs ?? 60_000 }
  private now(): Date { return this.deps.now?.() ?? new Date() }
}
