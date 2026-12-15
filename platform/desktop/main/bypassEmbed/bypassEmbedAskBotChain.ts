/**
 * 「此刻正在等谁」——`ask_bot` 防环的唯一依据（2026-12-10 Chief 定）。从 `bypassEmbedAskBot.ts` 抽出来。
 *
 * 三条边界：
 *  - 登记挂到**那一轮真的结束**（invoke 的 finally），不跟 40 秒同步窗口走：窗口过了我们不再返回，
 *    但目标那一轮还在跑，那正是以前漏判的地方；
 *  - 不依赖「谁知道是谁在调」：链条是我们自己发起调用时记的，模型自报与身份反推都不需要；
 *  - 判法三条：目标已在链里 → `cycle`；链非空且这一跳**不在任何频道回合里**（嵌套调用的特征：发起方那轮早已回完）
 *    → `chain-too-deep`；链非空但这一跳带着自己的频道回合（同时派两只）→ 放行，不误杀。
 *
 * 已知缺口（登记在案）：跨目标的环在「发起方没有任何频道回合」这一特征不成立时（例如两只都在
 * DSH 界面里被点开）可能判不出来；兜底是同目标 60 秒 12 次的配额（一任务一群后由 3 放宽，见 bypassEmbedAskBotLimits）。
 */

export type AskBotChainDecision = 'cycle' | 'chain-too-deep' | null

export type AskBotChain = Readonly<{
  /** 开始等这只目标（invoke 进入时）。 */
  enter: (botId: string) => void
  /** 那一轮真的结束（invoke 的 finally）。 */
  leave: (botId: string) => void
  /**
   * 这一跳该不该拒。`nested` = 此刻没有任何频道回合在飞（嵌套调用的特征），由调用方判定。
   */
  decide: (targetBotId: string, nested: boolean, depth?: number) => AskBotChainDecision
  /** 当前链（日志用；顺序即进入顺序）。 */
  snapshot: () => string[]
}>

/**
 * 这一跳算不算「嵌套」（`decide` 的第二个入参）。判据只有一条：**没有频道回合就是嵌套**。
 *
 * 唯一的例外是 `root`：**产品进程发起的调用**（读者点了一下，经 `askOtherBot` 进来）同样没有频道
 * 回合，但它是独立的一单，不是套娃。不认这个根，只要此刻有别的 bot 一单在飞，跨目标防环就会把它
 * 误判成 `chain-too-deep`。`root` 只由平台的产品入口置位；`ask_bot` 工具与工作流都不传它。
 */
export function isNestedHop(caller: unknown, root: boolean | undefined): boolean {
  return caller === null && root !== true
}

export function createAskBotChain(): AskBotChain {
  const chain = new Set<string>()
  return {
    enter: (botId) => { chain.add(botId) },
    leave: (botId) => { chain.delete(botId) },
    decide: (targetBotId, nested, depth = 0) => {
      if (chain.size === 0) return null
      if (chain.has(targetBotId)) return 'cycle'
      /**
       * 嵌套调用（`askOther`）**允许一跳**：链里此刻只有「发起这条工作流的那只」（size === 1）时放行。
       *
       * 2026-12-11 真机：一帖一群的建群／公告／开场都在同一条工作流里调 `askOther`，
       * 轮到解散时链里已有两只 → 被判 `chain-too-deep`，**解散从来没成功过、群一直残留**。
       * 深度仍由 `askOther` 自己的 depth 闸管（只许一层），这里只放行「父 → 子」这一跳。
       */
      /**
       * 只放行**由 `askOther` 发起的第一跳**（`depth === 1`，且链里只有父那一只）。
       * 顶层第二次独立派活（`depth === 0`，没有频道回合）仍拒——那是跨目标环的典型形状。
       */
      if (nested && depth >= 1 && chain.size === 1) return null
      return nested ? 'chain-too-deep' : null
    },
    snapshot: () => [...chain]
  }
}

/**
 * `ask_bot` 的两处观测（2026-12-10 真机加的）：失败时只看到「拿不到来源」，
 * 分不清是「调用当刻没有在飞的频道回合」还是「字段在传递里丢了」。只观察、不改行为。
 */
type TraceLog = (event: string, fields: Record<string, unknown>) => void

export function traceAskBotCaller(
  log: TraceLog | undefined,
  input: {
    requestKey: string
    caller: Readonly<{ sessionId?: string; dispatchId?: string }> | null
    inFlightTurns: number | null
  }
): void {
  log?.('ask-bot-caller', {
    requestKey: input.requestKey,
    hasSession: input.caller?.sessionId !== undefined,
    hasDispatch: input.caller?.dispatchId !== undefined,
    inFlightTurns: input.inFlightTurns
  })
}

export function traceAskBotDeliver(
  log: TraceLog | undefined,
  input: { requestKey: string; part: string; code?: string }
): void {
  log?.('ask-bot-deliver', {
    requestKey: input.requestKey,
    part: input.part,
    ok: input.code === undefined,
    ...(input.code === undefined ? {} : { code: input.code })
  })
}

/**
 * 目标解析的三行日志（2026-12-11 从 `bypassEmbedAskBot` 搬过来：主文件已顶到 500 行上限）。
 *
 * 只负责拼字段与落日志，判断仍在调用方；三行分开的理由见各自注释（解析失败要能看出「现在都有谁」、
 * 同名副本要能看出「为什么选这一个」、映射失效要能看出「谁换成了谁」）。
 */
export function traceAskBotUnresolved(log: TraceLog | undefined, input: Readonly<{
  requestKey?: string
  requestedName: string
  code: string
  liveNames: readonly string[]
  candidates: readonly Record<string, unknown>[]
}>): void {
  log?.('ask-bot-target-unresolved', { ...input })
}

export function traceAskBotRemapped(log: TraceLog | undefined, input: Readonly<{
  roleId: string
  mappedId: string
  liveId: string
}>): void {
  log?.('ask-bot-target-remapped', { ...input })
}

export function traceAskBotResolved(log: TraceLog | undefined, input: Readonly<{
  requestKey?: string
  requestedName: string
  roleId: string
  targetBotId: string
  candidates: readonly Record<string, unknown>[]
}>): void {
  log?.('ask-bot-resolved', { ...input })
}

/** 防环拒绝的那一行（载荷多、主文件顶线，所以放这里；判断仍由调用方做）。 */
export function traceAskBotDispatchRefused(log: TraceLog | undefined, input: Readonly<{
  reason: string
  chain: readonly unknown[]
  requestKey?: string
  targetBotId: string
}>): void {
  log?.('ask-bot-dispatch-refused', { ...input })
}
