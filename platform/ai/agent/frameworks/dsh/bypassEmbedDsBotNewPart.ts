/**
 * 应用启动时给应用内 bot 换一段（2026-12-12 用户定：每天从零开始，别把几百条历史背在身上）。
 *
 * 调 ds-bot 的 `/api/bot` `new-part`（`channel.js:1235`，专门给 overflow/重复失败恢复用），
 * 换完给管理员发一句「【新的一天】上一段已经收起来了」。**任何失败只记 warn，不影响启动。**
 *
 * 触发节奏（用户 2026-12-13 定）：**每次启动切一次，不启动不切**。见 startNewPartForBotsOncePerLaunch。
 *
 * 为什么有「首帧之后 + 并发有界」这一层（2026-12-13 启动量测，同一台账 12:28:45.825→12:29:38.768）：
 * 24 只**串行** await，跨度 52.9 秒，其中 6.7 秒落在首帧之前；单只看 0.55–0.79 秒，中间三次
 * 7.7 / 8.8 / 14.5 秒的停顿是主线程被别的启动活占住，不是请求本身慢。所以改两件事，**一只都不少**：
 * 1. 整批挪到首帧之后（再等 2 秒，与迁移那道门同一口径），别和首帧抢主线程；
 * 2. 每次最多 `NEW_PART_CONCURRENCY` 只在飞——串行的跨度会被主线程停顿放大，并发把停顿摊薄。
 * 「每个 bot 每次启动换一次」是用户规则，这一层只改**什么时候切、几只一起切**，不改切几只。
 */
import { waitForRendererFirstFrame } from '@platform/desktop/window/rendererFirstFrame.ts'
import { deferUntilAfterFirstFrame } from '@platform/desktop/window/startupDeferral.ts'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs.ts'

/**
 * 启动换段开关（2026-12-12 用户定：先关掉才能测压缩——启动就换段，历史永远是空的）。
 * 默认 true（2026-12-12 真机：关掉后卡在坏会话里连续失败 6 次，先救出来；要测压缩再用 env 关掉）。
 * `MACROBAY_NEW_PART_ON_STARTUP=0` 可临时关，测完改回 true。同一个开关以后也管「每单换段」。
 */
export const NEW_PART_ON_STARTUP = true

export function newPartOnStartupEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.MACROBAY_NEW_PART_ON_STARTUP === '0') return false
  return NEW_PART_ON_STARTUP || env.MACROBAY_NEW_PART_ON_STARTUP === '1'
}

export const NEW_PART_OPENING = '【新的一天】上一段已经收起来了；有活我会带单号和材料给你。'

/**
 * 「本次应用启动是否已经换过段」的闸。
 *
 * 触发点是子进程 ready，而子进程会崩、会被拉起——原来没有任何闸，于是应用重启、
 * 子进程崩溃重启都会把正在跑的会话当场切段（用户 2026-12-13 报的「跑一半又给我切一次」，
 * 日志里累计 4734 次 new-part-started）。
 *
 * 闸放在**进程内存**里：主进程重启 = 新的一次启动 = 自然归零；同一次启动里无论
 * ready 多少次只切一次。不是按日期，所以一天里重启几次就切几次，不重启就一直不切。
 */
export interface NewPartLaunchGate {
  /** 本次启动已经成功换过段（≥1 个 bot），之后不再换。 */
  started: boolean
  /** 正在换段（防同一时刻两次 ready 并发进来）。 */
  inFlight: boolean
}

export function createNewPartLaunchGate(): NewPartLaunchGate {
  return { started: false, inFlight: false }
}

/** 本进程（＝本次应用启动）的闸。 */
const processLaunchGate = createNewPartLaunchGate()

/**
 * 生产入口：本次应用启动只换一次段。
 *
 * 失败语义：一个请求都没发出去（握手失败）或一个都没换成 → 不占闸，下次 ready 还能重试
 * （那时会话本来就还没被切过，重试不破坏任何正在跑的东西）；只要换成了 ≥1 个，
 * 本次启动就不再换，子进程之后再重启也不会切掉正在跑的会话。
 */
export async function startNewPartForBotsOncePerLaunch(
  input: Parameters<typeof startNewPartForBots>[0] & Readonly<{ launch?: NewPartLaunchGate }>
): Promise<Readonly<{ started: number; failed: number }>> {
  const launch = input.launch ?? processLaunchGate
  if (launch.started || launch.inFlight) {
    input.log?.('new-part-skipped', { reason: 'already-this-launch' })
    return { started: 0, failed: 0 }
  }
  launch.inFlight = true
  try {
    const result = await startNewPartForBots(input)
    if (result.started > 0) launch.started = true
    return result
  } finally {
    launch.inFlight = false
  }
}

/**
 * 一批里同时在飞的换段请求上限。
 *
 * 串行实测跨度 52.9 秒，且被主线程停顿放大（单只 0.55–0.79 秒）；全 24 只一起发又会同时给 DSH
 * 压 24 条换段＋24 个开场回合。4 是「把停顿摊薄」与「不把子进程打满」之间的取值。
 */
export const NEW_PART_CONCURRENCY = 4

/** 等首帧的上界：本机离群一次 23.4 秒才出首帧，20 秒那种上界会变成「等到就放行」假绿。 */
export const NEW_PART_FIRST_FRAME_TIMEOUT_MS = 60_000

/** 失败那几只的补跑间隔：够一轮频道应答结束，又不至于把「本次启动换段」拖到下一件事后面。 */
export const NEW_PART_RETRY_DELAY_MS = 3_000

export type NewPartDeferral = (task: () => void | Promise<void>) => void

/**
 * 生产上那道门：等渲染层首帧（上界 60 秒）→ 再等 2 秒（同一瞬间主进程还在挂载、订阅 IPC、
 * 广播一轮）→ 才换段。**超时也照跑**：首帧打点丢了不等于不换段。
 */
export function deferNewPartUntilAfterFirstFrame(
  task: () => void | Promise<void>,
  log?: (event: string, fields?: Record<string, unknown>) => void
): void {
  deferUntilAfterFirstFrame({
    waitForFirstFrame: () => waitForRendererFirstFrame({ timeoutMs: NEW_PART_FIRST_FRAME_TIMEOUT_MS }),
    task,
    onOutcome: (outcome, waitedMs) => log?.('new-part-deferred', { outcome, waitedMs }),
    onError: (error) => log?.('new-part-deferred-failed', { message: error instanceof Error ? error.message : String(error) })
  })
}

/**
 * 子进程 ready 时的接线（composition 只调这一处）：开关 + 「本次启动一次」+ 「首帧之后再跑」一起管。
 *
 * 不 await——启动流程不等换段；`defer` 只给用例注入（生产走首帧那道门）。
 * 反向判据：把 `defer` 换成直接调用，首帧前的 `new-part` 请求立刻出现在用例里（见同名用例）。
 */
export function startNewPartOnReady(input: Readonly<{
  url: string
  dshHome: string
  fetchImpl: typeof fetch
  /** 只给用例：换哪几只、本文件里换一段是「一次启动一次」，用例要自己拿一个干净的闸。 */
  botNames?: readonly string[]
  launch?: NewPartLaunchGate
  log?: (event: string, fields?: Record<string, unknown>) => void
  defer?: NewPartDeferral
}>): void {
  if (!newPartOnStartupEnabled()) return
  const run = (): void => { void startNewPartForBotsOncePerLaunch(input) }
  const defer = input.defer ?? ((task) => deferNewPartUntilAfterFirstFrame(task, input.log))
  defer(run)
}

/** 有界并发：同时在飞的最多 `limit` 个，一只都不跳过（顺序与花名册一致地进入）。 */
async function runBounded<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const size = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, items.length) : 1
  let next = 0
  const lanes = Array.from({ length: Math.max(size, 0) }, async () => {
    for (;;) {
      const index = next
      next += 1
      const item = items[index]
      if (item === undefined) return
      await worker(item)
    }
  })
  await Promise.all(lanes)
}

export async function startNewPartForBots(input: Readonly<{
  url: string
  dshHome: string
  fetchImpl: typeof fetch
  /** 不给就是花名册全量（用户 2026-12-12：名单从花名册取，不手写）。 */
  botNames?: readonly string[]
  /** 换段后给这几只发开场；不给＝所有换段目标都发。 */
  openingFor?: string | readonly string[]
  /** 同时在飞的上限；不给＝`NEW_PART_CONCURRENCY`。只影响快慢，不影响切几只。 */
  concurrency?: number
  /** 失败那几只的补跑间隔；不给＝`NEW_PART_RETRY_DELAY_MS`（用例传 0）。 */
  retryDelayMs?: number
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): Promise<Readonly<{ started: number; failed: number }>> {
  let cookies: string | null = null
  let base: string
  try {
    const handshake = await input.fetchImpl(input.url, { method: 'GET' })
    if (!handshake.ok) {
      input.log?.('new-part-handshake-failed', { status: handshake.status })
      return { started: 0, failed: 0 }
    }
    base = new URL(input.url).origin
    const raw = typeof handshake.headers.getSetCookie === 'function' ? handshake.headers.getSetCookie()[0] ?? '' : ''
    cookies = raw.split(';')[0]?.trim() ?? null
  } catch (error) {
    input.log?.('new-part-handshake-failed', { message: error instanceof Error ? error.message : String(error) })
    return { started: 0, failed: 0 }
  }
  const post = async (endpoint: string, payload: Record<string, unknown>): Promise<Response | null> => {
    try {
      return await input.fetchImpl(`${base}/api/bot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookies === null ? {} : { cookie: cookies }) },
        body: JSON.stringify({ endpoint, payload })
      })
    } catch (error) {
      input.log?.('new-part-post-failed', { endpoint, message: error instanceof Error ? error.message : String(error) })
      return null
    }
  }
  const bots = readBotsForRoster(input.dshHome)
  const targets = input.botNames === undefined ? bots : bots.filter((bot) => input.botNames!.includes(bot.name))
  const concurrency = Number.isInteger(input.concurrency) && (input.concurrency ?? 0) >= 1 ? input.concurrency! : NEW_PART_CONCURRENCY
  const retryDelayMs = Number.isFinite(input.retryDelayMs) && (input.retryDelayMs ?? -1) >= 0 ? input.retryDelayMs! : NEW_PART_RETRY_DELAY_MS
  const batchStartedAt = Date.now()
  input.log?.('new-part-batch', { targets: targets.length, concurrency })
  const switched = new Set<string>()
  let remainingFailures: Array<(typeof targets)[number]> = []
  const switchOne = async (bot: (typeof targets)[number]): Promise<void> => {
    const requestStartedAt = Date.now()
    const response = await post('new-part', { botId: bot.id, manual: true })
    // 单只耗时进日志：下次量「慢在哪一只」不用再靠相邻两行相减（那会把主线程停顿算进来）。
    const durationMs = Date.now() - requestStartedAt
    if (response === null || response.status !== 200) {
      remainingFailures.push(bot)
      input.log?.('new-part-failed', { name: bot.name, status: response?.status ?? 'no-response', durationMs })
      return
    }
    switched.add(bot.name)
    input.log?.('new-part-started', { name: bot.name, durationMs })
    const openingTargets = input.openingFor === undefined ? null : typeof input.openingFor === 'string' ? [input.openingFor] : input.openingFor
    if (openingTargets !== null && !openingTargets.includes(bot.name)) return
    // 开场只是打个招呼；失败不影响换段，也不影响启动。
    const sent = await post('send', { sessionId: bot.id, text: NEW_PART_OPENING, requestId: `new-part-opening:${bot.id}:${Date.now()}` })
    if (sent === null || sent.status !== 200) input.log?.('new-part-opening-failed', { name: bot.name })
  }
  await runBounded(targets, concurrency, switchOne)
  /**
   * 失败补一次（只一次，有界）。
   *
   * 为什么会有失败：「当前这一轮还没答完」时 ds-bot 拒换（`Wait for the current turn to finish`）。
   * 换段挪到首帧之后（本次改动）之后，这个时刻可能正撞上频道在答；不补就变成「这次启动少换一只」，
   * 违反「每只每次启动换一次」。失败的那几只 3 秒后再来一轮，仍失败就具名记着，不再重试。
   */
  if (remainingFailures.length > 0) {
    const retryRound = remainingFailures
    remainingFailures = []
    input.log?.('new-part-retry', { count: retryRound.length, delayMs: retryDelayMs })
    await new Promise<void>((resolve) => {
      if (retryDelayMs === 0) { resolve(); return }
      const timer = setTimeout(resolve, retryDelayMs)
      timer.unref?.()
    })
    await runBounded(retryRound, concurrency, switchOne)
  }
  const result = { started: switched.size, failed: remainingFailures.length }
  input.log?.('new-part-batch-done', { ...result, targets: targets.length, durationMs: Date.now() - batchStartedAt })
  return result
}
