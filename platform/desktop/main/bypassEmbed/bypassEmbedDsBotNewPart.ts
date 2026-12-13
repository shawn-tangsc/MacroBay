/**
 * 应用启动时给应用内 bot 换一段（2026-12-12 用户定：每天从零开始，别把几百条历史背在身上）。
 *
 * 调 ds-bot 的 `/api/bot` `new-part`（`channel.js:1235`，专门给 overflow/重复失败恢复用），
 * 换完给管理员发一句「【新的一天】上一段已经收起来了」——只发给要接活的（小道童），
 * 其余角色不发起模型回合（省一次调用）。**任何失败只记 warn，不影响启动。**
 *
 * 触发节奏（用户 2026-12-13 定）：**每次启动切一次，不启动不切**。见 startNewPartForBotsOncePerLaunch。
 */
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'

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
 * 子进程 ready 时的接线（composition 只调这一处）：开关 + 「本次启动一次」一起管。
 * 不 await——启动流程不等换段；失败只记 warn。
 */
export function startNewPartOnReady(input: Readonly<{
  url: string
  dshHome: string
  fetchImpl: typeof fetch
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): void {
  if (!newPartOnStartupEnabled()) return
  void startNewPartForBotsOncePerLaunch(input)
}

export async function startNewPartForBots(input: Readonly<{
  url: string
  dshHome: string
  fetchImpl: typeof fetch
  /** 不给就是花名册全量（用户 2026-12-12：名单从花名册取，不手写）。 */
  botNames?: readonly string[]
  /** 换段后给这几只发开场；不给＝所有换段目标都发。 */
  openingFor?: string | readonly string[]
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
  let started = 0
  let failed = 0
  const targets = input.botNames === undefined ? bots : bots.filter((bot) => input.botNames!.includes(bot.name))
  for (const bot of targets) {
    const response = await post('new-part', { botId: bot.id, manual: true })
    if (response === null || response.status !== 200) {
      failed += 1
      input.log?.('new-part-failed', { name: bot.name, status: response?.status ?? 'no-response' })
      continue
    }
    started += 1
    input.log?.('new-part-started', { name: bot.name })
    const openingTargets = input.openingFor === undefined ? null : typeof input.openingFor === 'string' ? [input.openingFor] : input.openingFor
    if (openingTargets !== null && !openingTargets.includes(bot.name)) continue
    // 开场只是打个招呼；失败不影响换段，也不影响启动。
    const sent = await post('send', { sessionId: bot.id, text: NEW_PART_OPENING, requestId: `new-part-opening:${bot.id}:${Date.now()}` })
    if (sent === null || sent.status !== 200) input.log?.('new-part-opening-failed', { name: bot.name })
  }
  return { started, failed }
}
