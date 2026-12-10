/**
 * `ask_bot({ botName, goal, requestKey? })` 的**核心逻辑**（2026-12-10 第二笔）。
 *
 * 为什么要有它：派活走 DSH 的 `delegate_work` 会把投递地址（会话 id）写进 works/calls，
 * 一旦那只 bot 被重置/改名换会话，结果就投进死地址（今天的丢件那一整类）。
 * `ask_bot` 只在**这一刻**按名字解析出当前 bot，发一次任务、等终态、把正文交回——不写地址、不留台账。
 *
 * 边界（Chief 2026-12-10 + 架构师稿）：
 *  - 目标只认**花名册里的角色**：名字先对角色表，再用花名册映射取当前 botId；
 *    名字带「 · 时刻」的历史副本一律 `history-copy`，绝不许把活派进历史会话；
 *  - 模糊一律 `bot-not-found`，不挑最像的；
 *  - 失败闭集 7 个，每个一句人话（营销定稿），`goal-too-long` 的数字用 `{limit}` 参数；
 *  - 配额：同一目标单位时间上限、同一次派生最多 N 次；超了给中性句，不是「失败/稍后再试」；
 *  - 幂等：同一 `requestKey` 在窗口内只产生一次调用；
 *  - 超时 120 秒，并且必须小于频道回合的工具超时（见 `ASK_BOT_TIMEOUT_MS` 的注释）。
 */
/**
 * 同步窗口 **45 秒**（架构师 2026-12-10 判）：频道「首响应」是 60 秒，包一层更长的必然先被判「没反应」，
 * 而活还在跑、还在花钱。所以 45 秒内同步返回结果；超过就返回「已派出，还在跑」+ requestKey，
 * 结果走异步补投，绝不让人干等。
 */
/**
 * 同步窗口（= 同步/异步的分界，不是读者的等待预算）：Chief 2026-12-10 定 40 秒。
 * 频道首响应 60 秒从「发出去」算，祖师爷拿到结果后还要写完那句回话——45 秒只留 15 秒，
 * 一篇帖子必踩线；40 秒留 20 秒。
 */
export const ASK_BOT_SYNC_WINDOW_MS = 40_000
/** 内层（目标那一轮）自己的上限：比同步窗口长——否则 45 秒一到就永远拿不到结果。 */
export const ASK_BOT_INNER_TIMEOUT_MS = 300_000
/** 频道一次回合的上限：`bypassEmbedDsBotChat` 的 DEFAULT_TOTAL_MS；同步窗口必须短于它。 */
export const CHANNEL_TURN_TIMEOUT_MS = 300_000
/** 频道「首响应」上限：45 秒必须短于它，否则用户先看到「没反应」。 */
export const CHANNEL_FIRST_RESPONSE_MS = 60_000
export const ASK_BOT_GOAL_LIMIT = 4_000
export const ASK_BOT_IDEMPOTENCY_WINDOW_MS = 10 * 60_000
/** 同一目标在窗口内最多被派几次。 */
export const ASK_BOT_TARGET_WINDOW_MS = 60_000
export const ASK_BOT_TARGET_LIMIT = 3
/** 同一次触发（一个 requestKey）最多派生几单。 */
export const ASK_BOT_DERIVED_LIMIT = 3

/** 派活类型（必填、无默认）：只决定「要不要追问第二问拿过程」，不参与任何正文切分。 */
export type AskBotKind = 'post' | 'lookup' | 'analysis'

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


export type AskBotFailure = Readonly<{ code: AskBotFailureCode; text: string }>

/**
 * 七个失败码各一句人话（营销定稿），另加两档：
 * `history-copy`（重置后留下的改名副本，不是当前角色）、`quota-exceeded`（主动不派）。
 * 句子会发到频道，**不得列候选名单、不得出现内部 id / 端口 / 「去设置」**。
 */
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
  }
}

export type AskBotRole = Readonly<{ roleId: string; name: string; enabled?: boolean }>

export type AskBotTargetResolution =
  | { ok: true; roleId: string; botId: string; name: string }
  | { ok: false; code: 'bot-not-found' | 'bot-disabled' | 'history-copy' }

/**
 * 目标解析：**名字 → 角色 → 花名册映射 → 当前 botId**。
 *
 * 为什么不能直接拿名字去比 bot 列表：重置是「改名 + 新建」，旧的仍在（名字带「 · 时刻」）。
 * 直接比列表会命中历史副本，那一次的活写进旧会话，读者在当前角色里永远看不到。
 */
export function resolveAskBotTarget(input: {
  botName: string
  roles: readonly AskBotRole[]
  rosterMap: Readonly<Record<string, string>>
  botExists: (botId: string) => boolean
}): AskBotTargetResolution {
  const requested = input.botName.trim()
  if (requested === '') return { ok: false, code: 'bot-not-found' }
  // 精确等于角色名；不 trim 大小写之外的任何东西，也不模糊。
  const role = input.roles.find((candidate) => candidate.name === requested)
  if (role === undefined) {
    // 名字像「角色名 · 时刻」这种副本 → 具名拒绝，别落到「找不到」误导读者。
    const copyOf = input.roles.find((candidate) => requested.startsWith(`${candidate.name} · `))
    return { ok: false, code: copyOf === undefined ? 'bot-not-found' : 'history-copy' }
  }
  if (role.enabled === false) return { ok: false, code: 'bot-disabled' }
  const botId = input.rosterMap[role.roleId]
  if (botId === undefined || botId === '' || !input.botExists(botId)) return { ok: false, code: 'bot-not-found' }
  return { ok: true, roleId: role.roleId, botId, name: role.name }
}

export type AskBotRecordSink = (entry: {
  kind: 'post' | 'lookup' | 'analysis'
  processText: string
  deliverable: string
  botName: string
  requestKey: string
  at: number
}) => void | Promise<void>

export type AskBotInvocationResult =
  | { ok: true; text: string; usage?: number | null }
  | { ok: false; code: 'timeout' | 'invoke-failed' | 'empty-answer' | 'aborted' }

export type AskBotOutcome =
  | { ok: true; text: string }
  /** 45 秒内没答完：不返回失败，交一句「已派出，还在跑」+ requestKey，结果走异步补投。 */
  | { ok: true; text: string; pending: true; requestKey: string }
  | { ok: false; failure: AskBotFailure }

export type AskBotAccounting = Readonly<{
  taskKind: 'channel-reply'
  callerBotId: string
  targetBotId: string
  goal: string
  at: number
  usage: number | 'absent'
}>

/** 冷却/计数窗口：按「目标 botId」与「requestKey」各一份。 */
type Buckets = Map<string, number[]>

export function createAskBot(deps: {
  roles: () => readonly AskBotRole[]
  rosterMap: () => Readonly<Record<string, string>>
  botExists: (botId: string) => boolean
  /** 真正发任务：同会话串行、幂等键、watchdog 由端口内部负责；这里只要结果。 */
  invoke: (input: {
    botId: string
    goal: string
    requestKey: string
    timeoutMs: number
    signal?: AbortSignal
  }) => Promise<AskBotInvocationResult>
  /** 45 秒后仍在跑：完成时把正文直投回那条频道会话（0 条或多条由调用方判 ambiguous）。 */
  deliverAsync?: (input: { text: string; requestKey: string; botName: string }) => Promise<void>
  syncWindowMs?: number
  record: (entry: AskBotAccounting) => void
  /** 记录端口（§12）：未注入 → no-op + 一条具名日志，交付照发。 */
  recordSink?: AskBotRecordSink | null
  now?: () => number
  /** 入站派发已派生几次（同一次触发）；不传就不限。 */
  derivedCount?: (requestKey: string) => number
  log?: (event: string, fields: Record<string, unknown>) => void
}): {
  ask: (input: {
    botName: string
    goal: string
    kind: AskBotKind
    requestKey?: string
    callerBotId: string
  }) => Promise<AskBotOutcome>
} {
  const now = deps.now ?? (() => Date.now())
  const targetHits: Buckets = new Map()
  const idempotency = new Map<string, AskBotOutcome>()
  const idempotencyAt = new Map<string, number>()
  const inFlight = new Map<string, Promise<AskBotOutcome>>()

  function withinWindow(hits: number[] | undefined, at: number, windowMs: number): number[] {
    return (hits ?? []).filter((hit) => at - hit < windowMs)
  }

  async function run(input: {
    botName: string
    goal: string
    kind: AskBotKind
    requestKey?: string
    callerBotId: string
  }): Promise<AskBotOutcome> {
    const goal = input.goal.trim()
    if (goal.length > ASK_BOT_GOAL_LIMIT) {
      return { ok: false, failure: { code: 'goal-too-long', text: askBotFailureText('goal-too-long') } }
    }
    const resolution = resolveAskBotTarget({
      botName: input.botName,
      roles: deps.roles(),
      rosterMap: deps.rosterMap(),
      botExists: deps.botExists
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
    const controller = new AbortController()
    const invocationPromise = deps.invoke({
      botId: resolution.botId,
      goal,
      requestKey: key,
      timeoutMs: ASK_BOT_INNER_TIMEOUT_MS,
      signal: controller.signal
    }).catch(() => ({ ok: false as const, code: 'invoke-failed' as const }))

    // 同步窗口：45 秒内拿到就同步回；拿不到就交回执，让这一轮先结束（结果不丢，走异步补投）。
    const windowMs = deps.syncWindowMs ?? ASK_BOT_SYNC_WINDOW_MS
    const raced = await Promise.race([
      invocationPromise.then((value) => ({ kind: 'settled' as const, value })),
      new Promise<{ kind: 'expired' }>((resolve) => {
        const timer = setTimeout(() => resolve({ kind: 'expired' }), windowMs)
        timer.unref?.()
      })
    ])
    if (raced.kind === 'expired') {
      // 不取消内层：这一单还在跑，结果是异步补投要用的那份。取消只发生在「外层真的放弃」时
      // （调用方 abort signal / 进程退出），见 createAskBot 的 cancel 出口。
      void invocationPromise.then(async (value) => {
        if (!value.ok || deps.deliverAsync === undefined) return
        const text = value.text.trim()
        if (text === '') return
        try {
          await deps.deliverAsync({ text, requestKey: key, botName: resolution.name })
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
    deps.record({
      taskKind: 'channel-reply',
      callerBotId: input.callerBotId,
      targetBotId: resolution.botId,
      goal,
      at,
      usage: invocation.ok ? (invocation.usage ?? 'absent') : 'absent'
    })
    if (!invocation.ok) {
      return { ok: false, failure: { code: invocation.code, text: askBotFailureText(invocation.code) } }
    }
    let raw = invocation.text.trim()
    if (raw === '') return { ok: false, failure: { code: 'empty-answer', text: askBotFailureText('empty-answer') } }
    // 读者收到的就是问 1 的原文（不解析、不裁剪、不按标题猜边界）。
    const deliverable = raw
    // 问 2 与记录都不挡交付：交付先成立，记录是观测（失败只落日志、不撤回、不重派）。
    if (input.kind === 'post') {
      void askProcessText(deps, resolution.botId, goal, key)
        .then((processText) => recordRun(deps, {
          kind: input.kind, processText, deliverable, botName: resolution.name, requestKey: key, at
        }))
        .catch(() => undefined)
    } else {
      void recordRun(deps, {
        kind: input.kind, processText: '', deliverable, botName: resolution.name, requestKey: key, at
      })
    }
    return { ok: true, text: deliverable }
  }

  return {
    async ask(input) {
      const key = input.requestKey
      if (key !== undefined) {
        const cached = idempotency.get(key)
        const cachedAt = idempotencyAt.get(key)
        if (cached !== undefined && cachedAt !== undefined && now() - cachedAt < ASK_BOT_IDEMPOTENCY_WINDOW_MS) return cached
        const pending = inFlight.get(key)
        // 并发两次同一个 requestKey：只发一次，第二个等同一个 promise（用例钉住「只产出一份」）。
        if (pending !== undefined) return pending
      }
      const promise = run(input)
      if (key === undefined) return promise
      inFlight.set(key, promise)
      try {
        const outcome = await promise
        idempotency.set(key, outcome)
        idempotencyAt.set(key, now())
        return outcome
      } finally {
        inFlight.delete(key)
      }
    }
  }
}

/**
 * MCP 工具外壳（`readOnly: false` —— 它会真的让另一只 bot 干活）。
 * 结果的两种形态：
 *  - 成功：正文原样交回（`structuredContent` 里也放一份，DSH 不用解 text）；
 *  - 失败：`isError: true` + 那一句人话，模型会把它当「这次没成」而不是「对方回答了这句话」。
 */
export function createAskBotTool(askBot: ReturnType<typeof createAskBot>, callerBotId: string): {
  name: 'ask_bot'
  description: string
  inputSchema: Record<string, unknown>
  readOnly: false
  call: (input: unknown) => Promise<{ content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }>
} {
  return {
    name: 'ask_bot',
    description:
      '让花名册里的另一个角色去做一件事，等它答完把**读者可见正文**交回来。目标按完整角色名指定。'
      + '交付契约：返回的正文要么是能直接复制发布的成稿，要么是一句人话说清这单为什么不能出；'
      + '不许交半成品、不许交过程笔记。派活时在 goal 里写明要哪种。'
      + '结果拿不到就照实回读者，不要猜；不要用 delegate_work 派活。',
    readOnly: false,
    inputSchema: {
      type: 'object',
      properties: {
        botName: { type: 'string', description: '完整角色名（例如「戌狗 · 永续持仓」），必须与花名册一致' },
        kind: {
          type: 'string',
          enum: ['post', 'lookup', 'analysis'],
          description: 'post=要一稿交给读者的成品（会再追问一次判断过程，过程不进正文）；lookup/analysis=整段即答案'
        },
        goal: {
          type: 'string',
          description: `要它做的事；不超过 ${ASK_BOT_GOAL_LIMIT} 字。成稿类要写明「只回成稿本身：`
            + '不写 skill 名、判据代号、过程小标题、分隔线；不能出稿时只回一句人话说明缺哪块」'
        },
        requestKey: { type: 'string', description: '同一次触发用同一个键；10 分钟内重复只办一次' }
      },
      required: ['botName', 'goal', 'kind']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { botName?: unknown; goal?: unknown; requestKey?: unknown; kind?: unknown }
      const kind = input.kind === 'post' || input.kind === 'lookup' || input.kind === 'analysis' ? input.kind : undefined
      if (kind === undefined) {
        return {
          content: [{ type: 'text' as const, text: '这次没派出去：没有说明要哪一种交付。' }],
          structuredContent: { failure: 'kind-missing' },
          isError: true
        }
      }
      const outcome = await askBot.ask({
        botName: String(input.botName ?? ''),
        goal: String(input.goal ?? ''),
        kind,
        callerBotId,
        ...(typeof input.requestKey === 'string' && input.requestKey !== '' ? { requestKey: input.requestKey } : {})
      })
      if (outcome.ok) {
        return {
          content: [{ type: 'text' as const, text: outcome.text }],
          // `deliverable` = 读者可见正文（转发与直投都取这一份，不各自再看一遍 text）。
          structuredContent: { text: outcome.text, deliverable: outcome.text }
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

/**
 * 问 2：同一单再问一句「把判断过程单独交我一份，不进正文」。
 * 空一次就再问一次（总轮数上限 3：问 1 + 问 2 + 一次追问）；仍空 → 返回空串（记录 absent）。
 */
async function askProcessText(
  deps: Parameters<typeof createAskBot>[0],
  botId: string,
  goal: string,
  key: string
): Promise<string> {
  const ask = async (requestKey: string): Promise<string> => {
    const result = await deps.invoke({
      botId,
      goal: `${goal}\n\n另外把这一稿的判断过程单独交我一份，不进正文。只交过程，不要重复成稿。`,
      requestKey,
      timeoutMs: ASK_BOT_INNER_TIMEOUT_MS
    }).catch(() => ({ ok: false as const, code: 'invoke-failed' as const }))
    return result.ok ? result.text.trim() : ''
  }
  const first = await ask(`${key}:process`)
  if (first !== '') return first
  return ask(`${key}:process-2`)
}

/** 记录一条：未注入 → 明确 no-op 日志；抛错只记日志（交付已经发生，不撤回）。 */
async function recordRun(
  deps: Parameters<typeof createAskBot>[0],
  entry: Parameters<AskBotRecordSink>[0]
): Promise<void> {
  const sink = deps.recordSink
  if (sink === null || sink === undefined) {
    deps.log?.('ask-bot-record-skipped', { reason: 'no-sink', requestKey: entry.requestKey, kind: entry.kind })
    return
  }
  try {
    await sink(entry)
    deps.log?.('ask-bot-recorded', { requestKey: entry.requestKey, kind: entry.kind, processLength: entry.processText.length })
  } catch (error) {
    deps.log?.('ask-bot-record-failed', {
      requestKey: entry.requestKey, kind: entry.kind, message: error instanceof Error ? error.message : String(error)
    })
  }
}
