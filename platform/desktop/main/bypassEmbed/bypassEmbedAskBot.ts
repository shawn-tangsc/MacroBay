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

export const ASK_BOT_SYNC_WINDOW_MS = 40_000
/** 内层（目标那一轮）自己的上限：比同步窗口长，否则窗口一到就永远拿不到结果。 */
export const ASK_BOT_INNER_TIMEOUT_MS = 300_000
export const CHANNEL_TURN_TIMEOUT_MS = 300_000
export const CHANNEL_FIRST_RESPONSE_MS = 60_000
export const ASK_BOT_GOAL_LIMIT = 4_000
export const ASK_BOT_IDEMPOTENCY_WINDOW_MS = 10 * 60_000
export const ASK_BOT_TARGET_WINDOW_MS = 60_000
export const ASK_BOT_TARGET_LIMIT = 3
export const ASK_BOT_DERIVED_LIMIT = 3

/** 来源类别只能取投递契约那个闭集（2026-12-10 Chief：不加 `workflow:*` 新档——
 * 内容去重只对 `inbound-reply`/`agent-notify` 生效，新档等于拿新链换掉已有保证）。 */
export type AskBotDeliverySourceType = ChannelDeliverySource

export type AskBotFailureCode =
  | 'bot-not-found'
  | 'bot-disabled'
  | 'history-copy'
  | 'goal-too-long'
  | 'timeout'
  | 'invoke-failed'
  | 'empty-answer'
  | 'aborted'
  /** 配额：不是故障，是「我们这次主动不派」。 */
  | 'quota-exceeded'
  /** 未注册的工作流：拒绝，不回落。 */
  | 'workflow-unknown'
  /** 产品要投频道，但拿不到发起这次调用的会话上下文：不猜频道。 */
  | 'caller-context-missing'

export type AskBotFailure = Readonly<{ code: AskBotFailureCode; text: string }>

/** 失败句（营销定稿的 7 句 + 三档中性句）。读者可见文案里不许出现内部 id / 端口 /「去设置」。 */
export function askBotFailureText(code: AskBotFailureCode, input: { name?: string; limit?: number; count?: number } = {}): string {
  switch (code) {
    case 'bot-not-found':
      return `没找到叫「${input.name ?? ''}」的角色。请用完整名字重说一次。`
    case 'bot-disabled':
      return '这个角色现在没有启用，不能派活。'
    case 'history-copy':
      return '这是一个历史副本，不是当前角色；请派给当前的那一个。'
    case 'goal-too-long':
      return `这一单要它做的事太长了（超过 ${String(input.limit ?? ASK_BOT_GOAL_LIMIT)} 字），拆短一点再派。`
    case 'timeout':
      return '它这次没在时限内答完，没有拿到结果。'
    case 'invoke-failed':
      return '它这次没跑起来，详情记在本地日志里。'
    case 'empty-answer':
      return '它跑完了，但这次什么都没答出来。'
    case 'aborted':
      return '这一单被取消了，没有结果。'
    case 'quota-exceeded':
      return `这一条已经派了 ${String(input.count ?? ASK_BOT_DERIVED_LIMIT)} 件事，先等它们回来。`
    case 'workflow-unknown':
      return '这次没派出去：没有这种办理方式。'
    case 'caller-context-missing':
      return '这次没能把结果发回来：找不到它来自哪个对话。'
  }
}

export type AskBotRole = Readonly<{ roleId: string; name: string; enabled?: boolean }>

export type AskBotTargetResolution =
  | { ok: true; roleId: string; botId: string; name: string }
  | { ok: false; code: 'bot-not-found' | 'bot-disabled' | 'history-copy' }

/** 目标解析：名字 → 角色表 → 花名册映射 → 当前 botId（不拿显示名去比 bot 列表）。 */
export function resolveAskBotTarget(input: {
  botName: string
  roles: readonly AskBotRole[]
  rosterMap: Readonly<Record<string, string>>
  botExists: (botId: string) => boolean
}): AskBotTargetResolution {
  const requested = input.botName.trim()
  if (requested === '') return { ok: false, code: 'bot-not-found' }
  const role = input.roles.find((candidate) => candidate.name === requested)
  if (role === undefined) {
    const copyOf = input.roles.find((candidate) => requested.startsWith(`${candidate.name} · `))
    return { ok: false, code: copyOf === undefined ? 'bot-not-found' : 'history-copy' }
  }
  if (role.enabled === false) return { ok: false, code: 'bot-disabled' }
  const botId = input.rosterMap[role.roleId]
  if (botId === undefined || botId === '' || !input.botExists(botId)) return { ok: false, code: 'bot-not-found' }
  return { ok: true, roleId: role.roleId, botId, name: role.name }
}

export type AskBotInvocationResult =
  | { ok: true; text: string; usage?: number | null }
  | { ok: false; code: 'timeout' | 'invoke-failed' | 'empty-answer' | 'aborted' }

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
  callerBotId: string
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

export function registerAskBotWorkflow(name: string, impl: AskBotWorkflow): void {
  if (name.trim() === '') throw new Error('ask-bot-workflow-name-required')
  workflows.set(name, impl)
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
}

type Buckets = Map<string, number[]>

export function createAskBot(deps: {
  roles: () => readonly AskBotRole[]
  rosterMap: () => Readonly<Record<string, string>>
  botExists: (botId: string) => boolean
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
    callerBotId: string
    targetBotId: string
    code: string
    detail?: string
  }) => Promise<{ ok: true } | { ok: false; code: string }>
  /** 发起这次调用的会话上下文（频道回合）；拿不到就不许猜。 */
  callerContext?: () => Readonly<{ sessionId?: string; dispatchId?: string }> | null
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
    callerBotId: string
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

  async function invokeTarget(botId: string, text: string, requestKey: string, signal?: AbortSignal): Promise<AskBotInvocationResult> {
    return deps.invoke({ botId, goal: text, requestKey, timeoutMs: ASK_BOT_INNER_TIMEOUT_MS, ...(signal === undefined ? {} : { signal }) })
      .catch(() => ({ ok: false as const, code: 'invoke-failed' as const }))
  }

  async function run(input: {
    botName: string
    goal: string
    workflow?: string
    requestKey?: string
    callerBotId: string
  }): Promise<AskBotOutcome> {
    const goal = input.goal.trim()
    if (goal.length > ASK_BOT_GOAL_LIMIT) {
      return { ok: false, failure: { code: 'goal-too-long', text: askBotFailureText('goal-too-long') } }
    }
    // 没给 workflow = 普通提问（问一句拿回正文）；给了就必须是注册过的，不回落。
    const impl = input.workflow === undefined ? undefined : registry.get(input.workflow)
    if (input.workflow !== undefined && impl === undefined) {
      return { ok: false, failure: { code: 'workflow-unknown', text: askBotFailureText('workflow-unknown') } }
    }
    const resolution = resolveAskBotTarget({
      botName: input.botName, roles: deps.roles(), rosterMap: deps.rosterMap(), botExists: deps.botExists
    })
    if (!resolution.ok) {
      return { ok: false, failure: { code: resolution.code, text: askBotFailureText(resolution.code, { name: input.botName }) } }
    }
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

    const key = input.requestKey ?? `ask:${resolution.botId}:${String(at)}:${goal.slice(0, 24)}`
    const caller = deps.callerContext?.() ?? null
    /** 工作流成功投出去的段数：>0 表示读者已经收到了，这一轮该静默。 */
    let deliveredParts = 0
    /** 这一单里 sourceId → 第一次用它的 part（只用来发现「一个 id 被两段用了」）。 */
    const sourceUse = new Map<string, string>()
    const context: AskBotWorkflowContext = {
      requestKey: key,
      botName: resolution.name,
      goal,
      caller: {
        botId: input.callerBotId,
        ...(caller?.sessionId === undefined ? {} : { sessionId: caller.sessionId }),
        ...(caller?.dispatchId === undefined ? {} : { dispatchId: caller.dispatchId })
      },
      ask: async (text) => {
        const result = await invokeTarget(resolution.botId, text, `${key}:ask`)
        return result.ok ? result.text : ''
      },
      deliver: async (text, part = 'deliverable', source) => {
        if (deps.deliverAsync === undefined) return { ok: false as const, code: 'deliver-unavailable' }
        if (caller?.sessionId === undefined && caller?.dispatchId === undefined) {
          // 不许猜频道：产品要投，但我们不知道它从哪个对话来。
          return { ok: false as const, code: 'caller-context-missing' }
        }
        // source 原样下传：裁剪、补前缀、换名都会让产品按它反查不到自己的那一条。
        if (source !== undefined) {
          // 只观察、不拦：同一个 sourceId 若被两个 part 用上，投递层会认为「同一条已经发过」，
          // 第二条静默不发。这里留一行证据，真机上不用猜为什么少了署名。
          const firstPart = sourceUse.get(source.sourceId)
          if (firstPart === undefined) sourceUse.set(source.sourceId, part)
          else if (firstPart !== part) {
            deps.log?.('ask-bot-source-collision', {
              requestKey: key, sourceId: source.sourceId, firstPart, part
            })
          }
        }
        const delivered = await deps.deliverAsync({ text, requestKey: key, part, ...(source === undefined ? {} : { source }) })
        if (delivered.ok) deliveredParts += 1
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
          callerBotId: input.callerBotId,
          targetBotId: resolution.botId,
          code: reason.code,
          ...(reason.detail === undefined ? {} : { detail: reason.detail })
        })
      }
    }

    inFlightTargets.add(resolution.botId)

    // 有 workflow：受理即返回——不卡窗口。结果与失败都由工作流经 deliver 投出去。
    if (impl !== undefined) {
      if (caller?.sessionId === undefined && caller?.dispatchId === undefined) {
        inFlightTargets.delete(resolution.botId)
        return { ok: false, failure: { code: 'caller-context-missing', text: askBotFailureText('caller-context-missing') } }
      }
      void Promise.resolve()
        .then(() => impl(context))
        .catch((error: unknown) => {
          deps.log?.('ask-bot-workflow-failed', {
            requestKey: key, message: error instanceof Error ? error.message : String(error)
          })
        })
        .finally(() => { inFlightTargets.delete(resolution.botId) })
      return {
        ok: true,
        accepted: true,
        // 台词（「已经安排」）只写在祖师爷 instructions 里：平台返回体只交事实与约束，不替它念台词。
        text: '已受理：读者会直接收到这条结果。这一轮不要复述成稿、不要追加内容。'
      }
    }

    try {
      // 普通提问（没有 workflow）：40 秒内答完就同步回；超时交回执，内层继续跑。
      const windowMs = deps.syncWindowMs ?? ASK_BOT_SYNC_WINDOW_MS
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
        callerBotId: input.callerBotId,
        targetBotId: resolution.botId,
        goal,
        at,
        usage: invocation.ok ? (invocation.usage ?? 'absent') : 'absent'
      })
      if (!invocation.ok) {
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

/**
 * MCP 工具外壳：`ask_bot({ botName, goal, workflow, requestKey? })`。
 * `workflow` 的可选值**运行时**由注册表生成；平台代码里不写任何产品词。
 */
export function createAskBotTool(
  askBot: ReturnType<typeof createAskBot>,
  callerBotId: string,
  workflowNames: () => readonly string[]
): {
  name: 'ask_bot'
  description: string
  inputSchema: Record<string, unknown>
  readOnly: false
  call: (input: unknown) => Promise<{ content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }>
} {
  return {
    name: 'ask_bot',
    description:
      '让花名册里的另一个角色去做一件事，等它答完把正文交回来。目标按完整角色名指定。'
      + 'workflow 决定这件事怎么办（由工作流自己定义，平台只负责问与答）；不认识的 workflow 会被拒绝。'
      + '结果拿不到就照实回读者，不要猜；不要用 delegate_work 派活。',
    readOnly: false,
    get inputSchema() {
      return {
        type: 'object',
        properties: {
          botName: { type: 'string', description: '完整角色名（例如「戌狗 · 永续持仓」），必须与花名册一致' },
          goal: { type: 'string', description: `要它做的事；不超过 ${ASK_BOT_GOAL_LIMIT} 字` },
          workflow: { type: 'string', enum: [...workflowNames()], description: '用哪种办理方式（运行时由注册表给出）' },
          requestKey: { type: 'string', description: '同一次触发用同一个键；10 分钟内重复只办一次' }
        },
        required: ['botName', 'goal', 'workflow']
      }
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { botName?: unknown; goal?: unknown; workflow?: unknown; requestKey?: unknown }
      const outcome = await askBot.ask({
        botName: String(input.botName ?? ''),
        goal: String(input.goal ?? ''),
        workflow: String(input.workflow ?? ''),
        callerBotId,
        ...(typeof input.requestKey === 'string' && input.requestKey !== '' ? { requestKey: input.requestKey } : {})
      })
      if (outcome.ok) {
        const silent = 'silent' in outcome && outcome.silent === true
        return {
          content: [{ type: 'text' as const, text: outcome.text }],
          structuredContent: silent ? { silent: true } : { text: outcome.text, deliverable: outcome.text }
        }
      }
      return {
        content: [{ type: 'text' as const, text: outcome.failure.text }],
        structuredContent: { failure: outcome.failure.code },
        isError: true
      }
    }
  }
}
