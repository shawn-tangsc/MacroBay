/**
 * Owner: platform/desktop/main/composition。
 *
 * `ask_bot` 并入**产品那台** MCP 服务之后，工具本体的装配（2026-12-10 用户拍板：合并）。
 *
 * 为什么合并：能力项那条路（`capability-save` + `bot-capability`）在祖师爷身上一直没生效——
 * 它本来就有一批只读能力，而 ds-bot 只在「原本零能力」时才 reconcile（`capabilities.js:365/370`），
 * 于是 `mcp-connected` 是真的、`mount: ready` 是真的、它那一轮的工具表里没有 `ask_bot` 也是真的。
 * 用户接受代价（这只 DSH 里所有 bot 都能看见并调用 `ask_bot`），换掉那条修不好的挂载。
 *
 * 三个钉死的事实：
 *  - **服务端只此一处注册**：工具挂在 `resolveBypassTools()` 的清单里，与产品只读工具同一台；
 *  - **端点调用当刻取**：`ensureDshReady()` 在每次 `invoke` 里现取，不依赖装配期的闭包 url；
 *  - **origin 的捕获点不动**：仍在 `withAskOrigin`（ask 被调用的那一刻）。
 *
 * 已知代价（写进提交说明）：派活身份不再可验——任何 bot 调它都会被当成合法调用。
 * 翻案条件：哪天需要「按调用者拒绝」。那天要恢复的是 per-bot 鉴权，不是再开第二台服务。
 */

import { dirname } from 'node:path'

import type { McpServerTool } from '../../../../mcp/server'
import type { PlatformDatabase } from '../../../../storage/platformDatabase/createPlatformDatabase'
import { createAskBot, createAskBotTool, listAskBotWorkflowNames, setAskBotWorkflowLog } from '@platform/ai/agent/capabilities/askBot'
import { ASK_BOT_INNER_TIMEOUT_MS } from '@platform/ai/agent/capabilities/askBot'
import { mapDshInvocationToAskBot } from '@platform/ai/agent/capabilities/askBot'
import { limitMessageText } from '../../composition/messageLimit'
import { readBotsForRoster } from '@platform/ai/agent/capabilities/roster'
import { readRosterMap } from '@platform/ai/agent/capabilities/roster'
import { readGeneratedDshRoles } from '@platform/ai/agent/capabilities/roster'
import { CHANNEL_BOT_NAME, CHIEF_NAME } from '@platform/ai/agent/capabilities/roster'
import { ensureDshReady, dshProcessAccess, startFreshPartBeforeTask } from '@platform/ai/agent/capabilities/runtime'
import { inFlightChannelTurnCount } from '../../../../channels/currentChannelTurn'
import { createDshHttpTransport } from '@platform/ai/agent/capabilities/invocation'
import { createDshInvocationPort } from '@platform/ai/agent/capabilities/invocation'
import { runInBotLane } from '@platform/ai/agent/frameworks/dsh/dshBotLane'
import { getPlatformFetch } from '../../../../network/platformFetch'
import { createGroupReader, type GroupReader } from '@platform/ai/agent/capabilities/groupTask'
import { asAskBotDeliveryPart, askBotOriginFor, deliverAskBotResult, withAskOrigin } from '../../composition/askBotAsyncDelivery'
import { createAskBotFailureReporter } from '../../composition/askBotFailureWiring'
import { getAskBotUsageDatabase } from '../../composition/askBotUsageDatabase'
import { recordAskBotUsage } from '../../composition/askBotUsage'
import { beginChiefWorkLog } from '../../chiefWorkLog'

/**
 * 合并后**没有调用者身份**了：服务端一份令牌，谁都能调。
 * 这里记一个固定值，只用于日志与失败回告，不参与任何判断（不许假装知道是谁）。
 */
export const MACROBAY_MCP_CALLER = 'macrobay-mcp'

/** 启动补写用的群原文读口（应用装配时登记；没装配就是 undefined——调用方自己判）。 */
let groupTailReaderForStartup: GroupReader['readTail'] | undefined

export function setGroupTailReaderForStartup(reader: GroupReader['readTail'] | undefined): void {
  groupTailReaderForStartup = reader
}

export function getGroupTailReaderForStartup(): GroupReader['readTail'] | undefined {
  return groupTailReaderForStartup
}

/**
 * 平台侧 ask_bot 的**产品可用入口**（用户 2026-12-11：丑牛要真建群，手里得有个能喊人的东西）。
 *
 * 为什么不是新协议：`ask_bot` 已经是一台服务、一份配额、一套防环；产品再要一条通道，
 * 就会出现「两套 ask 语义」。这里只把同一个实例交出去——`askOther({botName, goal})`。
 *
 * 拿不到（工具还没被创建）时返回 null，调用方给具名失败，**不静默当一个空实现**。
 */
/** 产品能用的那一格：`ask({botName, goal})`，与工具走同一个实例、同一份配额与防环。 */
export type PlatformAskBot = Pick<ReturnType<typeof createAskBot>, 'ask'>

/**
 * 产品入口一次同步等多久：**120 秒**。产品进程没有频道可收回执，「40 秒后回 pending」等于把迟到回执丢掉；
 * 建群那一步的单问闸本身是 90 秒（`groupCreate.ts`），这里必须比它长，让调用方自己的 deadline 先到先算。
 */
export const PRODUCT_ASK_SYNC_WINDOW_MS = 120_000

/**
 * ask_bot 的任务边界键：同一单的主问题（`<requestKey>`）与工作流里的追问（`<requestKey>:ask`）
 * 共用一次换段；下一单（不同 requestKey）换新段。换段由 `startFreshPartBeforeTask` 按 runId 记账。
 */
export function askBotTaskKeyOf(requestKey: string): string {
  return requestKey.replace(/:ask$/u, '')
}

/**
 * 把实例包成产品入口。**只多做两件事**：把这次调用标成根（`root: true`）——产品进程没有频道回合，
 * 不标的话只要此刻有别的 bot 一单在飞就会被防环误判成 `chain-too-deep`；把同步窗拉长到
 * `PRODUCT_ASK_SYNC_WINDOW_MS`——建群比普通问答慢，40 秒就判 pending 会把迟到回执丢掉。
 * 配额与目标解析全部留在实例里，这里不加第二套判断。
 */
export function platformAskBotOf(
  askBot: ReturnType<typeof createAskBot>,
  syncWindowMs: number = PRODUCT_ASK_SYNC_WINDOW_MS
): PlatformAskBot {
  return { ask: (input) => askBot.ask({ ...input, root: true, syncWindowMs }) }
}

let platformAskBot: PlatformAskBot | null = null

export function platformAskBotHandle(): PlatformAskBot | null {
  return platformAskBot
}

/** 只给用例用：把入口复位，避免用例之间互相影响。 */
export function resetPlatformAskBotForTest(): void {
  platformAskBot = null
}

/** 只给用例用：装上/卸下入口（生产只有 createAskBotPlatformTool 会写它）。 */
export function setPlatformAskBotForTest(handle: PlatformAskBot | null): void {
  platformAskBot = handle
}

export function createAskBotPlatformTool(input: {
  log: (event: string, fields?: Record<string, unknown>) => void
  database?: () => PlatformDatabase | null
}): McpServerTool {
  setAskBotWorkflowLog(input.log)
  const bots = () => {
    const home = dshProcessAccess()?.dshHome
    return home === undefined ? [] : readBotsForRoster(home)
  }
  const root = () => {
    const home = dshProcessAccess()?.dshHome
    return home === undefined ? undefined : dirname(home)
  }

  /**
   * 群原文读口（一份实现、两处用：工作流上下文，以及启动补写留痕）。
   *
   * 启动补写要它，是因为群原文**只有应用进程读得到**——应用外的 bot 一律被策略挡住。
   * 所以这里把它放进模块级槽位，产品侧启动时经 `groupTailReaderForStartup()` 取一次。
   */
  // 懒建：装配这个工具时**不许碰** electron 的 net（用例里没有 electron，碰了就炸）；
  // 真去读群那一刻才建，行为与之前一样。
  let cachedGroupTailReader: GroupReader['readTail'] | undefined
  const groupTailReader: GroupReader['readTail'] = async (request) => {
    if (cachedGroupTailReader === undefined) {
      cachedGroupTailReader = createGroupReader({
        ensureChild: async () => {
          const url = await ensureDshReady()
          return url === undefined ? { ok: false as const, detail: 'dsh-not-running' } : { ok: true as const, url }
        },
        fetchImpl: getPlatformFetch(),
        log: input.log
      }).readTail
    }
    return cachedGroupTailReader(request)
  }
  setGroupTailReaderForStartup(groupTailReader)

  const askBot: ReturnType<typeof createAskBot> = createAskBot({
    /**
     * 可派目标 = 生成的角色表 ＋ **主 Bot**（2026-12-11 用户：要一帖一群，得让巳蛇喊得动小道童）。
     *
     * 主 Bot 是 DSH 自建的（`CHIEF_NAME`），不在 `dsh-roles.json` 里，所以原来
     * `resolveAskBotTarget` 按角色名找不到它、直接回 `bot-not-found`——通道在、目标解析不过。
     * 这里把「活着的主 Bot」并进目标表：**只加它一个**，不把用户自建的 bot 都放进来。
     */
    roles: () => {
      const generated = readGeneratedDshRoles().map((role) => ({ roleId: role.id, name: role.name }))
      const chief = bots().find((bot) => bot.name === CHIEF_NAME)
      const channel = bots().find((bot) => bot.name === CHANNEL_BOT_NAME)
      return [
        ...generated,
        ...(chief === undefined ? [] : [{ roleId: 'chief', name: chief.name }]),
        ...(channel === undefined ? [] : [{ roleId: 'channel-bot', name: channel.name }])
      ]
    },
    rosterMap: () => {
      const base = root()
      return base === undefined ? {} : readRosterMap(base)
    },
    botExists: (botId) => bots().some((bot) => bot.id === botId),
    rosterBots: () => bots().map((bot) => ({ id: bot.id, name: bot.name })),
    // 只给 ask-bot-caller-snapshot 用：那一刀分开「没人等在飞」与「传递链丢了」。
    inFlightTurnCount: () => inFlightChannelTurnCount(),
    /**
     * 群原文的读口：产品工作流拿它替掉「从主 Bot 转述里抠标记」（架构师 2026-12-13 定的路子）。
     *
     * 端点**当刻取**（与 `invoke` 同一个出口）：子进程起来之前还没有 url，这时读就是
     * `child-not-running`——那是「我们没读到」，不是「群里没人说话」。
     */
    readGroupTail: groupTailReader,
    invoke: async (invocation) => runInBotLane({
      botId: invocation.botId,
      workKey: askBotTaskKeyOf(invocation.requestKey),
      log: (event, fields) => input.log(event, fields)
    }, async () => {
      // **端点调用当刻取**：合并之后 ask_bot 与产品工具同一台服务，它在子进程起来前就已经在，
      // 那时还没有 url；等到真的有人调这把工具，DSH 一定已经 ready。
      const port = createDshInvocationPort({
        // watchdog 的「无进展」判据默认 120 秒；而 ask_bot 要的是一整篇成稿，它这一轮在
        // 会话里落字之前，进度读数一直不变 → 长稿必被误判成卡死（2026-12-11 00:12 真机：
        // 发起后 127 秒判 timeout，回来空串）。这里按 ask_bot 自己的总预算放宽。
        idleProbeMs: ASK_BOT_INNER_TIMEOUT_MS,
        transport: createDshHttpTransport({
          resolveEndpoint: async () => {
            const url = await ensureDshReady()
            return url === undefined ? { state: 'unavailable' as const, reason: 'dsh-not-running' } : { state: 'ready' as const, url }
          },
          fetchImpl: getPlatformFetch()
        })
      })
      // 每次任务开始前先换一段干净 part（用户 2026-12-24：所有智能体任务，没有特例）。
      // 忙在端口里排队等当前轮结束；换段失败具名失败、不落旧 part；同一 requestKey 的追问共用这一段。
      const fresh = await startFreshPartBeforeTask({
        port,
        botId: invocation.botId,
        runId: askBotTaskKeyOf(invocation.requestKey),
        ...(invocation.roleId === undefined ? {} : { roleId: invocation.roleId }),
        log: (_level, event, fields) => input.log(event, fields)
      })
      // 换段失败不落旧 part（用户 2026-12-25）：这一单具名失败，不把新任务挤进上一单的段。
      if (fresh.state === 'failed') {
        return { ok: false, code: 'invoke-failed', dshCode: `fresh-part-failed:${fresh.code ?? 'unknown'}` }
      }
      const result = await port.invoke({
        botId: invocation.botId,
        ...(fresh.sessionId === undefined ? {} : { sessionId: fresh.sessionId }),
        idempotencyKey: invocation.requestKey,
        text: limitMessageText(invocation.goal, input.log),
        timeoutMs: invocation.timeoutMs,
        ...(invocation.signal === undefined ? {} : { signal: invocation.signal })
      })
      return mapDshInvocationToAskBot(result)
    }),
    // 2026-12-10 真机：`ask-bot-tool-enter` 进来了、参数也对，但立刻回 caller-context-missing——
    // 工作流这条路需要「这次调用来自哪个会话」，而合并时这条线没接上，`caller` 永远是 null。
    // 现在按 requestKey 现取：origin 在 ask 被调用那一刻已经记下（withAskOrigin），
    // 拿不到就仍然返回 null（不猜频道），但不再「永远拿不到」。
    callerContext: (requestKey: string) => {
      const origin = askBotOriginFor(requestKey)
      if (origin === null) return null
      // 2026-12-10 真机（23:40）：只交 dispatchId，工作流那边要「发起会话」的 sessionId，
      // 每一单都在 6 毫秒内回 caller-context-missing——而 origin 里本来就有它（频道登记时带上）。
      return {
        dispatchId: origin.dispatchId,
        ...(origin.sessionId === undefined ? {} : { sessionId: origin.sessionId })
      }
    },
    // 原语的日志出口（2026-12-10 真机）：没接这一格时 createAskBot 里 deps.log 是 undefined，
    // 于是 ask-bot-invoked / ask-bot-caller / ask-bot-deliver 一行都不落——构建产物里有、
    // 日志里 0 次，正是「日志与代码不同源」的来源。
    log: (event: string, fields: Record<string, unknown>) => input.log(event, fields),
    reportCallerFailure: createAskBotFailureReporter({ log: (event, fields) => input.log(event, fields) }),
    deliverAsync: async (delivery) => {
      const part = asAskBotDeliveryPart(delivery.part)
      if (part === null) {
        input.log('ask-bot-part-not-allowed', { requestKey: delivery.requestKey, part: delivery.part })
        return { ok: false as const, code: 'part-not-allowed' }
      }
      const result = await deliverAskBotResult({
        requestKey: delivery.requestKey,
        text: delivery.text,
        part,
        ...(delivery.source === undefined ? {} : { source: delivery.source }),
        log: (event, fields) => input.log(event, fields)
      })
      return result === 'delivered' || result === 'duplicate'
        ? { ok: true as const }
        : { ok: false as const, code: result }
    },
    record: (entry) => recordAskBotUsage({
      database: input.database?.() ?? getAskBotUsageDatabase(),
      bots: bots(),
      entry,
      log: input.log
    })
  })

  // origin 的捕获点不动：仍然是 ask 被调用的那一刻（workflow 是受理即返回，跑在收发那一轮之后）。
  const askWithOrigin = withAskOrigin(askBot)

  // 调用者身份传空：合并后没有 per-bot 令牌，记账会把它记成 null + identitySource:'mcp-shared'。
  const innerTool = createAskBotTool(askWithOrigin, listAskBotWorkflowNames, input.log)
  let dispatchSequence = 0
  const tool = {
    name: innerTool.name,
    description: innerTool.description,
    readOnly: innerTool.readOnly,
    get inputSchema() { return innerTool.inputSchema },
    call: async (raw: unknown) => {
      const args = (raw ?? {}) as { botName?: unknown; workflow?: unknown; requestKey?: unknown }
      const target = String(args.botName ?? '').trim()
      const workflow = String(args.workflow ?? '').trim()
      const requestKey = typeof args.requestKey === 'string' && args.requestKey !== '' ? args.requestKey : undefined
      const action = beginChiefWorkLog({
        kind: 'dispatch',
        workKey: `chief:dispatch:${requestKey ?? `call-${Date.now()}-${++dispatchSequence}`}`,
        titleParams: { target },
        payload: { ...(target === '' ? {} : { target }), ...(workflow === '' ? {} : { workflow }) },
        log: (event, fields) => input.log(event, fields)
      })
      try {
        const result = await innerTool.call(raw)
        if (result.isError === true) {
          const failure = result.structuredContent?.failure
          action.fail(typeof failure === 'string' ? failure : 'ask-bot-failed', { ...(target === '' ? {} : { target }), ...(workflow === '' ? {} : { workflow }) })
        } else {
          action.finish({ ...(target === '' ? {} : { target }), ...(workflow === '' ? {} : { workflow }) })
        }
        return result
      } catch (error) {
        action.fail('tool-failed', { ...(target === '' ? {} : { target }), ...(workflow === '' ? {} : { workflow }) })
        throw error
      }
    }
  }
  // 观测由工具外壳自己落（`4dab08525`：进门/失败/提前返回各一行，带用例）。
  // 这里不再包一层，免得同一次调用打两遍。
  // 一行说明它挂在哪台、叫什么：合并之后**没有第二台服务了**，别让人以为还有。
  input.log('ask-bot-transport', { via: 'macrobay-mcp', tool: 'ask_bot', capability: null })
  // 产品侧入口与工具**共用同一个实例**：同一份配额、同一套防环，不另开一套 ask 语义。
  platformAskBot = platformAskBotOf(askBot)
  return tool as unknown as McpServerTool
}
