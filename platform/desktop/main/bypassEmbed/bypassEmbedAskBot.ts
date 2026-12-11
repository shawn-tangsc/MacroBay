/**
 * `ask_bot` 的平台原语（2026-12-10 §13 重切后）：**问某个 bot 一句话、拿回正文**。
 *
 * 边界（Chief 2026-12-10）：
 *  - 平台只留「按名字解析当前 bot → 发一句 → 等终态 → 交回正文」这一件事；
 *  - **不解析正文**：不做标记切分、不追问第二问、不按内容裁剪——产品工作流要什么由工作流自己说；
 *  - 产品域的多轮问答 / 落库 / 推频道，由产品注册的 **workflow** 在自己的调用栈里做；
 *    平台只提供 `ask(text)`（再问一句）与 `deliver(text, part)`（投那条频道会话）两个动作；
 *  - 未注册的 workflow → `workflow-unknown`，**不回落**到任何默认；
 *  - 目标解析只走花名册映射；名字带「 · 时刻」的改名副本 → `history-copy`；模糊一律 `bot-not-found`。
 *
 * 同步窗口 40 秒：频道首响应 60 秒，祖师爷拿到结果后还要写完那句回话；超过窗口返回「已派出，还在跑」，
 * 结果走异步直投（`askbot:<requestKey>:<part>`，各 part 各自幂等）。
 */
import type { ChannelDeliverySource } from '../../../ai/agent-platform/channels/ChannelDeliveryContracts'

// 数字常量与失败句表各占一层（文件体积门禁 500 行，抽的是职责不是行数）。
export {
  ASK_BOT_SYNC_WINDOW_MS,
  ASK_BOT_INNER_TIMEOUT_MS,
  CHANNEL_TURN_TIMEOUT_MS,
  CHANNEL_FIRST_RESPONSE_MS,
  ASK_BOT_GOAL_LIMIT,
  ASK_BOT_IDEMPOTENCY_WINDOW_MS,
  ASK_BOT_TARGET_WINDOW_MS,
  ASK_BOT_TARGET_LIMIT,
  ASK_BOT_DERIVED_LIMIT
} from './bypassEmbedAskBotLimits'
import {
  ASK_BOT_DERIVED_LIMIT,
  ASK_BOT_GOAL_LIMIT,
  ASK_BOT_IDEMPOTENCY_WINDOW_MS,
  ASK_BOT_SYNC_WINDOW_MS,
  ASK_BOT_TARGET_LIMIT,
  ASK_BOT_TARGET_WINDOW_MS,
  ASK_BOT_INNER_TIMEOUT_MS
} from './bypassEmbedAskBotLimits'
import { askBotFailureText, type AskBotFailure, type AskBotFailureCode } from './bypassEmbedAskBotFailureText'
import { sameNameCandidates } from './bypassEmbedAskBotCandidates'
import { makeAsk, makeAskOther, makeAskWithStatus, type AskBotAskStatus, type AskOtherGoal, type AskOtherResult, type AskOnceWithStatus } from './askBotCrossAsk'
import { resolveAskBotTarget, type AskBotTargetResolution } from './bypassEmbedAskBotTargets'
import { createAskBotChain, isNestedHop, traceAskBotCaller, traceAskBotDeliver, traceAskBotRemapped, traceAskBotResolved, traceAskBotUnresolved, traceAskBotDispatchRefused } from './bypassEmbedAskBotChain'
import { askBotPostGoalOrFailure } from './bypassEmbedAskBotMaterial'
import { guardAskBotGoal } from './bypassEmbedAskBotPreflight'
import { currentChannelTurnMaterial, soleInFlightChannelTurn, type ChannelTurnMaterial } from '@platform/ai/agent-platform/channels/currentChannelTurn'

export type { AskBotFailure, AskBotFailureCode }
export { askBotFailureText }

/** 来源类别只能取投递契约那个闭集（2026-12-10 Chief：不加 `workflow:*` 新档——
 * 内容去重只对 `inbound-reply`/`agent-notify` 生效，新档等于拿新链换掉已有保证）。 */
export type AskBotDeliverySourceType = ChannelDeliverySource

export type { AskBotRole, AskBotTargetResolution } from './bypassEmbedAskBotTargets'
export { resolveAskBotTarget } from './bypassEmbedAskBotTargets'
import type { AskBotRole } from './bypassEmbedAskBotTargets'

export type AskBotInvocationResult =
  | { ok: true; text: string; usage?: number | null }
  | {
    ok: false
    code: 'timeout' | 'invoke-failed' | 'empty-answer' | 'aborted'
    /** DSH 自己的失败码与说明：**只进日志**，不许截断成人话、不许印给读者。 */
    dshCode?: string
    detail?: string
  }

export type AskBotOutcome =
  | { ok: true; text: string }
  /** 受理即返回：读者会直接收到结果，这一轮不复述、不追加（回哪句话由祖师爷 instructions 定）。 */
  | { ok: true; text: string; accepted: true }
  | { ok: true; text: string; pending: true; requestKey: string }
  | { ok: false; failure: AskBotFailure }

export type AskBotAccounting = Readonly<{
  taskKind: 'channel-reply'
  /** 这一单的稳定键：账本的 `id` 用它 → 同一单重试写进来是 `duplicate`，不会多记一行。 */
  requestKey: string
  targetBotId: string
  goal: string
  at: number
  usage: number | 'absent'
}>

/** 工作流上下文：平台交出去的全部能力就这两个动作。 */
export type AskBotWorkflowContext = Readonly<{
  requestKey: string
  botName: string
  goal: string
  caller: Readonly<{ botId: string; sessionId?: string; dispatchId?: string }>
  /** 让目标再说一句（同一个 bot、同一串行窗口）。 */
  ask: (text: string) => Promise<string>
  askWithStatus: AskOnceWithStatus
  /** 工作流自己的留痕口（每问一步一行）；没注入就是空函数，不影响行为。 */
  log: (event: string, fields: Record<string, unknown>) => void
  askOther: (goal: AskOtherGoal) => Promise<AskOtherResult>
  /**
   * 投到发起这次调用的那条频道会话；`part` 默认 `deliverable`，产品要发署名就传别的 part。
   * 每条 part 各自幂等（turnId = `askbot:<requestKey>:<part>`）。
   *
   * `source` 是可选的**来源身份**：一路原样写进投递记录的 `source_type` / `source_id`
   * （中间不丢、不改写），这样「某条判断发出去没有」能按它反查。不传就维持现状。
   * **一条消息一个 `sourceId`**（Chief 2026-12-10 定：就是 `<requestKey>`；署名并进成稿，
   * 不再单独投一条）。它进投递认领的唯一键，将来一条判断真要发多条消息时必须各自带不同的 id，
   * 否则第二条会被当成「同一条已经发过」而不发。平台不改写这个值，只把「同一个 id 被两个 part 用了」
   * 记成 `ask-bot-source-collision`（证据，不拦）。
   */
  deliver: (
    text: string,
    part?: string,
    source?: Readonly<{ sourceType: AskBotDeliverySourceType; sourceId: string }>
  ) => Promise<{ ok: true } | { ok: false; code: string }>
  /**
   * 回报「这单没能出稿，原因在这里」：平台把原因送到**发起会话里的交办人**，让它再说一句失败。
   * 成功路径永远不调它。键是 `askbot:<requestKey>:failure`，与 `:deliverable` / 其它 part 分开，
   * 不会因为「已经回过一句已经安排」被吞掉或去重。
   * `detail` 只给日志/排查，**不许直接当读者文案拼**（台词由文案键出）。
   */
  reportFailure: (reason: { code: string; detail?: string }) => Promise<{ ok: true } | { ok: false; code: string }>
}>

export type AskBotWorkflow = (context: AskBotWorkflowContext) => Promise<string | void>

const workflows = new Map<string, AskBotWorkflow>()

/** 注册表的日志出口（2026-12-10 真机：`workflow-unknown` 时没有一行能证明注册过没有，只能猜）；启动早期注入，没注入就不记、注册照旧。 */
let workflowLog: ((event: string, fields?: Record<string, unknown>) => void) | undefined

/**
 * 日志还没注入时先攒着：产品注册发生在启动早期，而装配（拿到 DSH 端口）在那之后——
 * 直接丢掉的话，「注册那一刻」这一行在真机上永远看不到，等于没加。
 */
const pendingRegistrations: string[] = []

export function setAskBotWorkflowLog(next: (event: string, fields?: Record<string, unknown>) => void): void {
  workflowLog = next
  for (const name of pendingRegistrations.splice(0)) {
    workflowLog('ask-bot-workflow-registered', { name, names: listAskBotWorkflowNames() })
  }
}

export function registerAskBotWorkflow(name: string, impl: AskBotWorkflow): void {
  if (name.trim() === '') throw new Error('ask-bot-workflow-name-required')
  workflows.set(name, impl)
  if (workflowLog === undefined) pendingRegistrations.push(name)
  else workflowLog('ask-bot-workflow-registered', { name, names: listAskBotWorkflowNames() })
}

export function getAskBotWorkflow(name: string): AskBotWorkflow | undefined {
  return workflows.get(name)
}

/** 工具说明里的可选值就来自这里（运行期生成，平台代码不写死任何产品词）。 */
export function listAskBotWorkflowNames(): string[] {
  return [...workflows.keys()].sort()
}

/** 只给用例：清空注册表。 */
export function resetAskBotWorkflowsForTest(): void {
  workflows.clear()
  pendingRegistrations.length = 0
}

type Buckets = Map<string, number[]>

export function createAskBot(deps: {
  roles: () => readonly AskBotRole[]
  rosterMap: () => Readonly<Record<string, string>>
  botExists: (botId: string) => boolean
  /** 花名册里的全部 bot（含重置留下的历史副本）：只给 `ask-bot-resolved` 算「还有哪些同名的」。 */
  rosterBots?: () => readonly Readonly<{ id: string; name: string }>[]
  invoke: (input: { botId: string; goal: string; requestKey: string; timeoutMs: number; signal?: AbortSignal }) => Promise<AskBotInvocationResult>
  /** 异步完成时把正文投回频道（唯一出口由频道层提供）；不传就不投。 */
  deliverAsync?: (input: {
    text: string
    requestKey: string
    part: string
    /** 产品给的来源身份，原样带到投递记录（不传就没有）。 */
    source?: Readonly<{ sourceType: AskBotDeliverySourceType; sourceId: string }>
  }) => Promise<{ ok: true } | { ok: false; code: string }>
  /** 把「这单没出稿」的原因送回交办人（频道侧提供；未注入 → 只记日志、返回 report-unavailable）。 */
  reportCallerFailure?: (input: {
    requestKey: string
    targetBotId: string
    code: string
    detail?: string
  }) => Promise<{ ok: true } | { ok: false; code: string }>
  /** 发起这次调用的会话上下文（频道回合）；拿不到就不许猜。 */
  callerContext?: (requestKey: string) => Readonly<{ sessionId?: string; dispatchId?: string }> | null
  quotaWaitMs?: number // 撞配额等一个窗口再重试的等待（用例注入小值；生产默认 60s）
  /** 本轮被引用推送的素材（生产默认读在飞回合登记；测试可注入）。 */
  readChannelMaterial?: () => ChannelTurnMaterial | null
  /** 那一刻有多少在飞的频道回合（只给诊断日志用；不传就不记这个数）。 */
  inFlightTurnCount?: () => number
  record?: (entry: AskBotAccounting) => void
  log?: (event: string, fields: Record<string, unknown>) => void
  now?: () => number
  derivedCount?: (requestKey: string) => number
  syncWindowMs?: number
  workflows?: Readonly<{
    get: (name: string) => AskBotWorkflow | undefined
    names: () => readonly string[]
  }>
}): {
  ask: (input: {
    botName: string
    goal: string
    workflow?: string
    requestKey?: string
    root?: boolean // 产品入口标的根调用：没有频道回合，但防环不按嵌套判（见 isNestedHop）
    syncWindowMs?: number // 这一次同步等多久（产品建群要跨过 90 秒闸；不传用实例默认 40 秒）
  }) => Promise<AskBotOutcome>
  /** 当前有在飞调用的目标 botId（重置互斥要查它）。 */
  inFlightTargets: () => string[]
} {
  const now = deps.now ?? (() => Date.now())
  const targetHits: Buckets = new Map()
  const idempotency = new Map<string, AskBotOutcome>()
  const idempotencyAt = new Map<string, number>()
  const inFlight = new Map<string, Promise<AskBotOutcome>>()
  const inFlightTargets = new Set<string>()
  const registry = deps.workflows ?? { get: getAskBotWorkflow, names: listAskBotWorkflowNames }

  function withinWindow(hits: number[] | undefined, at: number, windowMs: number): number[] {
    return (hits ?? []).filter((hit) => at - hit < windowMs)
  }

  // 防环：登记挂到那一轮真的结束（见 bypassEmbedAskBotChain 头注）。
  const chain = createAskBotChain()

  async function invokeTarget(botId: string, text: string, requestKey: string, signal?: AbortSignal): Promise<AskBotInvocationResult> {
    chain.enter(botId)
    try {
      return await deps.invoke({ botId, goal: text, requestKey, timeoutMs: ASK_BOT_INNER_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) })
        .catch(() => ({ ok: false as const, code: 'invoke-failed' as const }))
    } finally {
      chain.leave(botId)
    }
  }

  async function run(input: {
    botName: string
    goal: string
    workflow?: string
    requestKey?: string
    root?: boolean
    syncWindowMs?: number
  }, depth = 0): Promise<AskBotOutcome> {
    const preflight = guardAskBotGoal({
      goal: input.goal, workflow: input.workflow, requestKey: input.requestKey,
      hasWorkflow: (name) => registry.get(name) !== undefined,
      workflowNames: () => registry.names(), log: deps.log
    })
    if (!preflight.ok) return { ok: false, failure: preflight.failure }
    const baseGoal = preflight.baseGoal
    // 没给 workflow = 普通提问（问一句拿回正文）；给了就必须是注册过的，不回落。
    const impl = input.workflow === undefined ? undefined : registry.get(input.workflow)
    // 会话键只认「恰好一个在飞回合」：不在频道回合里就没有键，也就不会沿用上一轮素材。
    const post = askBotPostGoalOrFailure({ workflow: input.workflow, baseGoal, limit: ASK_BOT_GOAL_LIMIT, target: input.botName, readMaterial: () => (deps.readChannelMaterial ?? currentChannelTurnMaterial)(), conversationKey: soleInFlightChannelTurn()?.conversationKey, requestKey: input.requestKey, log: deps.log, now: now(), failureText: askBotFailureText })
    if (post !== null && !post.ok) return { ok: false, failure: post.failure }
    const goal = post?.ok === true ? post.goal : baseGoal
    const releasePost = post?.ok === true ? post.release : undefined
    const resolution = resolveAskBotTarget({
      botName: input.botName,
      roles: deps.roles(),
      rosterMap: deps.rosterMap(),
      botExists: deps.botExists,
      ...(deps.rosterBots === undefined ? {} : { bots: deps.rosterBots() })
    })
    if (!resolution.ok) {
      // 解析失败也要留一行：否则日志里只有 invoked 没有 resolved，等于断在半路（Chief 点名要的那条）。
      traceAskBotUnresolved(deps.log, {
        ...(input.requestKey === undefined ? {} : { requestKey: input.requestKey }),
        requestedName: input.botName,
        code: resolution.code,
        liveNames: (deps.rosterBots?.() ?? []).map((bot) => bot.name),
        candidates: sameNameCandidates(input.botName, deps.rosterBots?.() ?? [])
      })
      return { ok: false, failure: { code: resolution.code, text: askBotFailureText(resolution.code, { name: input.botName }) } }
    }
    if (resolution.remappedFrom !== undefined) {
      traceAskBotRemapped(deps.log, { roleId: resolution.roleId, mappedId: resolution.remappedFrom, liveId: resolution.botId })
    }
    // 解析到哪个 id、还有哪些同名的（历史副本）：同名副本存在时要能看出**为什么选了这一个**。
    traceAskBotResolved(deps.log, {
      ...(input.requestKey === undefined ? {} : { requestKey: input.requestKey }),
      requestedName: input.botName,
      roleId: resolution.roleId,
      targetBotId: resolution.botId,
      candidates: sameNameCandidates(input.botName, deps.rosterBots?.() ?? [])
    })
    const at = now()
    if (input.requestKey !== undefined && deps.derivedCount !== undefined
      && deps.derivedCount(input.requestKey) >= ASK_BOT_DERIVED_LIMIT) {
      return { ok: false, failure: { code: 'quota-exceeded', text: askBotFailureText('quota-exceeded', { count: ASK_BOT_DERIVED_LIMIT }) } }
    }
    const hits = withinWindow(targetHits.get(resolution.botId), at, ASK_BOT_TARGET_WINDOW_MS)
    if (hits.length >= ASK_BOT_TARGET_LIMIT) {
      targetHits.set(resolution.botId, hits)
      return { ok: false, failure: { code: 'quota-exceeded', text: askBotFailureText('quota-exceeded', { count: ASK_BOT_TARGET_LIMIT }) } }
    }
    targetHits.set(resolution.botId, [...hits, at])

    // depth > 0 是工作流内部的一跳，按产品根调用判（06:58 #DWEL：回改同一只写手被误判 cycle）。
    const rootCall = input.root === true || depth > 0
    const decision = chain.decide(resolution.botId, isNestedHop(deps.callerContext?.(input.requestKey ?? '') ?? null, rootCall), depth)
    if (decision !== null) {
      traceAskBotDispatchRefused(deps.log, {
        reason: decision, chain: chain.snapshot(), requestKey: input.requestKey, targetBotId: resolution.botId
      })
      return { ok: false, failure: { code: 'chain-too-deep', text: askBotFailureText('chain-too-deep') } }
    }

    const key = input.requestKey ?? `ask:${resolution.botId}:${String(at)}:${goal.slice(0, 24)}`
    deps.log?.('ask-bot-invoked', {
      requestKey: key,
      workflow: input.workflow ?? null,
      targetBotId: resolution.botId,
      targetName: resolution.name
    })
    const caller = deps.callerContext?.(key) ?? null
    traceAskBotCaller(deps.log, { requestKey: key, caller, inFlightTurns: deps.inFlightTurnCount?.() ?? null })
    let deliveredParts = 0 // >0 表示读者已收到，这一轮该静默
    const deliveredPartKeys = new Set<string>() // 同一单同 part 只投一次
    /** 这一单里 sourceId → 第一次用它的 part（只用来发现「一个 id 被两段用了」）。 */
    const sourceUse = new Map<string, string>()
    const context: AskBotWorkflowContext = {
      requestKey: key,
      botName: resolution.name,
      goal,
      ...(post?.ok === true && post.materialTitle !== undefined ? { materialTitle: post.materialTitle } : {}),
      caller: {
        // 合并后**没有调用者身份**：这一格只能是空串，不许用常量假装知道是谁（2026-12-10 Chief）。
        botId: '',
        ...(caller?.sessionId === undefined ? {} : { sessionId: caller.sessionId }),
        ...(caller?.dispatchId === undefined ? {} : { dispatchId: caller.dispatchId })
      },
      ask: makeAsk((text) => invokeTarget(resolution.botId, text, `${key}:ask`), (code) => deps.log?.('ask-bot-ask-failed', { requestKey: key, code })),
      askWithStatus: makeAskWithStatus((text) => invokeTarget(resolution.botId, text, `${key}:ask`)),
      log: (event, fields) => { deps.log?.(event, fields) },
      askOther: makeAskOther({
        depth, run: (goal) => run(goal, depth + 1),
        ...(deps.quotaWaitMs === undefined ? {} : { quotaWaitMs: deps.quotaWaitMs }),
        onQuotaWait: (fields) => { deps.log?.('quota-wait', { requestKey: key, ...fields }) }
      }),
      deliver: async (text, part = 'deliverable', source) => {
        if (deps.deliverAsync === undefined) return { ok: false as const, code: 'deliver-unavailable' }
        if (deliveredPartKeys.has(part)) { traceAskBotDeliver(deps.log, { requestKey: key, part, code: 'deliver-duplicate' }); return { ok: false as const, code: 'deliver-duplicate' } }
        if (caller?.sessionId === undefined && caller?.dispatchId === undefined) {
          // 不许猜频道：产品要投，但我们不知道它从哪个对话来。
          traceAskBotDeliver(deps.log, { requestKey: key, part, code: 'caller-context-missing' })
          return { ok: false as const, code: 'caller-context-missing' }
        }
        // source 原样下传；同一 sourceId 被两个 part 用上只记证据、不拦投递。
        if (source !== undefined) {
          const firstPart = sourceUse.get(source.sourceId)
          if (firstPart === undefined) sourceUse.set(source.sourceId, part)
          else if (firstPart !== part) {
            deps.log?.('ask-bot-source-collision', {
              requestKey: key, sourceId: source.sourceId, firstPart, part
            })
          }
        }
        const delivered = await deps.deliverAsync({ text, requestKey: key, part, ...(source === undefined ? {} : { source }) })
        traceAskBotDeliver(deps.log, { requestKey: key, part, ...(delivered.ok ? {} : { code: delivered.code }) })
        if (delivered.ok) { deliveredParts += 1; deliveredPartKeys.add(part) }
        return delivered
      },
      reportFailure: async (reason) => {
        // 「要不要告诉读者」由平台按「这次调用背后有没有读者在等」判，产品层不做这个判断。
        if (caller?.sessionId === undefined && caller?.dispatchId === undefined) {
          deps.log?.('ask-bot-quiet-outcome', { requestKey: key, code: reason.code, reason: 'no-caller' })
          return { ok: true as const }
        }
        if (deps.reportCallerFailure === undefined) {
          deps.log?.('ask-bot-failure-report-skipped', { requestKey: key, code: reason.code, reason: 'no-sink' })
          return { ok: false as const, code: 'report-unavailable' }
        }
        return deps.reportCallerFailure({
          requestKey: key,
          targetBotId: resolution.botId,
          code: reason.code,
          ...(reason.detail === undefined ? {} : { detail: reason.detail })
        })
      }
    }

    inFlightTargets.add(resolution.botId)

    if (impl !== undefined) {
      if (caller?.sessionId === undefined && caller?.dispatchId === undefined) {
        inFlightTargets.delete(resolution.botId)
        // 把两种病一刀分开（架构师 2026-12-10）：有 → 传递链丢了；没有 → 登记窗口没覆盖住这一轮。
        deps.log?.('ask-bot-caller-snapshot', {
          requestKey: key,
          hasSessionId: false,
          hasDispatchId: false,
          inFlightTurns: deps.inFlightTurnCount?.() ?? null
        })
        return { ok: false, failure: { code: 'caller-context-missing', text: askBotFailureText('caller-context-missing') } }
      }
      void Promise.resolve()
        .then(() => impl(context))
        .catch((error: unknown) => {
          deps.log?.('ask-bot-workflow-failed', {
            requestKey: key, message: error instanceof Error ? error.message : String(error)
          })
        })
        .finally(() => { inFlightTargets.delete(resolution.botId); releasePost?.() })
      return {
        ok: true,
        accepted: true,
        // 台词（「已经安排」）只写在祖师爷 instructions 里：平台返回体只交事实与约束，不替它念台词。
        text: '已受理：读者会直接收到这条结果。这一轮不要复述成稿、不要追加内容。'
      }
    }

    try {
      // 普通提问（没有 workflow）：40 秒内答完就同步回；超时交回执，内层继续跑。
      const windowMs = input.syncWindowMs ?? deps.syncWindowMs ?? ASK_BOT_SYNC_WINDOW_MS
      const invocationPromise = invokeTarget(resolution.botId, goal, key)
      const raced = await Promise.race([
        invocationPromise.then((value) => ({ kind: 'settled' as const, value })),
        new Promise<{ kind: 'expired' }>((resolve) => {
          const timer = setTimeout(() => resolve({ kind: 'expired' }), windowMs)
          timer.unref?.()
        })
      ])
      if (raced.kind === 'expired') {
        void invocationPromise.then(async (value) => {
          if (!value.ok || value.text.trim() === '' || deps.deliverAsync === undefined) return
          // 异步这半边的 origin 由投递方自己记（频道在 invoke 那一刻捕获）；origin 为空它自己记 origin-null。
          try {
            await deps.deliverAsync({ text: value.text.trim(), requestKey: key, part: 'deliverable' })
          } catch (error) {
            deps.log?.('ask-bot-async-delivery-failed', {
              requestKey: key, reason: error instanceof Error ? error.message : String(error)
            })
          }
        })
        return {
          ok: true,
          text: `已派出让「${resolution.name}」去做，还在跑；完成后我会把结果发过来。`,
          pending: true,
          requestKey: key
        }
      }
      const invocation = raced.value
      deps.record?.({
        taskKind: 'channel-reply',
        requestKey: key,
        targetBotId: resolution.botId,
        goal,
        at,
        usage: invocation.ok ? (invocation.usage ?? 'absent') : 'absent'
      })
      if (!invocation.ok) {
        deps.log?.('ask-bot-invoke-failed', {
          requestKey: key,
          targetBotId: resolution.botId,
          code: invocation.code,
          ...(invocation.dshCode === undefined ? {} : { dshCode: invocation.dshCode }),
          message: invocation.detail ?? ''
        })
        return { ok: false, failure: { code: invocation.code, text: askBotFailureText(invocation.code) } }
      }
      const text = invocation.text.trim()
      if (text === '') return { ok: false, failure: { code: 'empty-answer', text: askBotFailureText('empty-answer') } }
      return { ok: true, text }
    } catch (error) {
      deps.log?.('ask-bot-workflow-failed', { requestKey: key, message: error instanceof Error ? error.message : String(error) })
      return { ok: false, failure: { code: 'invoke-failed', text: askBotFailureText('invoke-failed') } }
    } finally {
      inFlightTargets.delete(resolution.botId)
    }
  }

  return {
    ask(input) {
      const key = input.requestKey
      if (key !== undefined) {
        const cached = idempotency.get(key)
        const cachedAt = idempotencyAt.get(key)
        if (cached !== undefined && cachedAt !== undefined && now() - cachedAt < ASK_BOT_IDEMPOTENCY_WINDOW_MS) return Promise.resolve(cached)
        const pending = inFlight.get(key)
        if (pending !== undefined) return pending
      }
      const promise = run(input)
      if (key === undefined) return promise
      inFlight.set(key, promise)
      return promise.then(
        (outcome) => { idempotency.set(key, outcome); idempotencyAt.set(key, now()); inFlight.delete(key); return outcome },
        (error: unknown) => { inFlight.delete(key); throw error }
      )
    },
    inFlightTargets: () => [...inFlightTargets]
  }
}

export { createAskBotTool } from './bypassEmbedAskBotTool'
