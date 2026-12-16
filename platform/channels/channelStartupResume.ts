import type { ChannelManagementResult } from './ChannelManagementContracts'
import type { ChannelManagementRepository } from './ChannelManagementRepository'

/**
 * 启动恢复：只按**读者的开启意图**逐条恢复，不做「保留最近启用那一条」的对账。
 *
 * 为什么去掉对账：「同一时间只允许一条频道启用」这个不变量已经拆了（多频道方案 §1b），
 * 启动时再按旧规则收口，等于把读者刚启用的第二条在下次启动时静默关掉——那正是要拆掉的行为。
 *
 * 三条边界：
 * - **只恢复 `requested_enabled = 1` 的通道**。被旧规则停用过的那条意图已被清零，它不在这份候选里，
 *   所以不会被自动打开（自动改读者状态是另一回事，提示在方案第 3 笔）。
 * - 瞬时失败（自检没过、运行时没起来）保留意图，**并按下面的退避重试**——重启那一刻代理/会话出网
 *   往往还没就绪，2026-12-11 现场就是这样：08:04:09 自检报 `telegram-network-unavailable`
 *   （摘要里 proxy=PROXY 127.0.0.1:7888、fetch=net），恢复链只保留了意图就收手，读者看到
 *   「开关是开的、运行时没起、界面显示关闭」，直到 08:12 他手动点了一次才起来。
 * - 只有凭据缺失/失效、频道不存在这类确定性问题才停用这条——把「这次没连上」当成「读者不想用」，
 *   会让读者每次启动都要重点一次。
 *
 * **每一条恢复失败都必须落一行可查的诊断**（`resume-failed`，带原因码、尝试次数、最后一次时刻）。
 * 以前失败只留在内存里，事后只能从「运行时没起」反推，连一句原因都没有——这正是这次事故查不下去的原因。
 *
 * **退避用尽不等于结束**（2026-12-15 事故）：那次 20:07 启动时系统代理真的没生效（代理客户端 20:00:57
 * 退出、20:09:25 才回来），5 次尝试 87 秒内全部落空，退避用尽时离代理回来只差 23 秒；之后整晚没人再试，
 * 手机推送一直死到读者自己重启。所以这里只负责**启动窗口内**的快速退避，用尽之后交给
 * `channelStartupResumeLate` 继续慢重试——「代理恢复了」也在那里被观察到。
 */

/** 瞬时失败：保留意图并重试；其余失败按确定性处理（停用）。 */
const TRANSIENT_FAILURE_CODES: readonly string[] = ['channel-smoke-failed', 'adapter-runtime-start-failed']

/**
 * 重试退避（毫秒）。总等待 ~46 秒：够等到启动期的代理/会话出网就绪，又不至于把启动拖成分钟级。
 * 不用指数无上限——恢复链在 `app.ts` 里是 `await` 的，拖太久会把界面首帧一起压住。
 */
export const CHANNEL_RESUME_RETRY_DELAYS_MS: readonly number[] = [1_000, 5_000, 15_000, 25_000]

export type ChannelStartupResumeDeps = {
  repository: ChannelManagementRepository
  /** 与别处同一个时钟（`ChannelManagementService.now()`），不在这里另取一个时间。 */
  now: () => string
  resumableChannelIds: () => string[]
  readChannel: (id: string) => { state: string; type: string } | null
  /** 平台是否已声明支持：只有已声明支持的频道才走 restart（restart 没有自检放行）。 */
  canEnableAdapter: (channel: { state: string; type: string }) => boolean
  restart: (input: { id: string; actorId: string }) => Promise<ChannelManagementResult> | ChannelManagementResult
  requestEnable: (input: { id: string; actorId: string }) => Promise<ChannelManagementResult> | ChannelManagementResult
  disable: (input: { id: string; actorId: string }) => void
  /** 重试等待（测试注入；生产用真计时器）。 */
  wait?: (ms: number) => Promise<void>
  /** 覆盖退避（测试用；生产用 `CHANNEL_RESUME_RETRY_DELAYS_MS`）。 */
  retryDelaysMs?: readonly number[]
  /**
   * 失败原因同步给**运行日志面板**（`channel_runtime_audits`）。管理审计是排查用的第二手材料，
   * 读者在设置页看的是运行日志那一张表：2026-12-15 那次那张表里一条都没有，读者只看到
   * 「开关是开的、状态是未启用」，没有一句为什么。
   */
  recordRuntimeFailure?: (channelId: string, code: string) => void
}

export async function resumeRequestedChannels(deps: ChannelStartupResumeDeps): Promise<void> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const delays = deps.retryDelaysMs ?? CHANNEL_RESUME_RETRY_DELAYS_MS
  for (const id of deps.resumableChannelIds()) {
    await resumeOne(deps, id, delays, wait)
  }
}

/** 一次恢复尝试的三种结局。分类只按**恢复链自己的桶码**，理由码只用来记事实。 */
export type ChannelResumeAttempt =
  | { kind: 'started' }
  /** 瞬时失败（自检没过、运行时没起来）：保住意图，还能再试。 */
  | { kind: 'transient'; code: string }
  /** 确定性问题（凭据没了、频道不存在）：再试也没用，停用并留结论。 */
  | { kind: 'deterministic'; code: string }

export function isTransientResumeCode(code: string): boolean {
  return TRANSIENT_FAILURE_CODES.includes(code)
}

/**
 * 只做**一次**恢复尝试，不在里面等。启动链与晚重试共用这一份：
 * 两边各写一套「什么算瞬时失败」，迟早一个说该重试、一个说该停用。
 */
export async function attemptResumeChannel(
  deps: ChannelStartupResumeDeps,
  id: string
): Promise<ChannelResumeAttempt> {
  const result = await attemptResume(deps, id)
  if (result.ok) return { kind: 'started' }
  const code = auditCodeOf(result)
  return isTransientResumeCode(result.code) ? { kind: 'transient', code } : { kind: 'deterministic', code }
}

async function resumeOne(
  deps: ChannelStartupResumeDeps,
  id: string,
  delays: readonly number[],
  wait: (ms: number) => Promise<void>
): Promise<void> {
  let attempts = 0
  let lastReason: string | null = null
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    attempts = attempt + 1
    const outcome = await attemptResumeChannel(deps, id)
    if (outcome.kind === 'started') return
    lastReason = outcome.code
    if (outcome.kind === 'deterministic') {
      // 确定性问题：停用（`disable` 自己会写状态与审计），并把这次恢复的结论也留一行。
      deps.disable({ id, actorId: 'channel-startup' })
      recordResumeFailure(deps, id, outcome.code, attempts, 'disabled')
      return
    }
    // 瞬时失败：先保住读者的开启意图，等一会儿再试（启动早期代理/会话出网常常还没就绪）。
    deps.repository.preserveResumeIntent(id, deps.now())
    const delay = delays[attempt]
    if (delay === undefined) break
    await wait(delay)
  }
  // 退避用尽：留一行可查的结论，并把意图保住（下次启动仍会试；运行时没起时 reader 能看到原因）。
  recordResumeFailure(deps, id, lastReason ?? 'adapter-runtime-start-failed', attempts, 'retry-exhausted')
}

async function attemptResume(deps: ChannelStartupResumeDeps, id: string): Promise<ChannelManagementResult> {
  const channel = deps.readChannel(id)
  try {
    return channel !== null && channel.state === 'runtime-ready' && deps.canEnableAdapter(channel)
      ? await deps.restart({ id, actorId: 'channel-startup' })
      // 没声明支持的平台走启用那条路：它带「现场自检通过就只启用这一条」的放行，
      // 否则一条靠自检启用的频道每次重启都要读者再点一次（用户 2026-11-04 报的 bug）。
      // 先把状态归一成 `ready`：退出时只围栏了运行代际，频道仍是 `enabled`，
      // 而「启用」这条路的 owner 只接受 ready/disabled，直接调会被当成「已经在跑」而不启动。
      : (deps.repository.preserveResumeIntent(id, deps.now()), await deps.requestEnable({ id, actorId: 'channel-startup' }))
  } catch (error) {
    // 抛出的异常同样是失败，不许让它变成「什么都没发生」。码仍走闭集里的总桶，
    // 真实原因（异常类型名）放进 `reason`，供审计那一行使用——不新造一个界面不认识的码。
    return {
      ok: false,
      code: 'adapter-runtime-start-failed',
      reason: error instanceof Error ? error.name : 'resume-threw'
    }
  }
}

/**
 * 恢复失败的可查结论。**只记事实**：哪条通道、什么原因码、试了几次、最后怎么处置的。
 * 不写成功——失败就是失败，界面上「开关开着但运行时没起」必须有这一行作为解释。
 */
export function recordResumeFailure(
  deps: ChannelStartupResumeDeps,
  id: string,
  code: string,
  attempts: number,
  disposition: 'disabled' | 'retry-exhausted'
): void {
  deps.repository.audit(id, 'channel-startup', 'resume-failed', code, deps.now(), {
    code,
    attempts: String(attempts),
    disposition,
    at: deps.now()
  })
  // 同一行事实也进运行日志面板：读者在那里看「为什么没起来」，而那张表是他唯一能看到的那张。
  deps.recordRuntimeFailure?.(id, code)
}

/** 审计用原因码：`channel-smoke-failed` 的真实原因在 `reason` 上（`telegram-network-unavailable` 这类）。 */
function auditCodeOf(result: ChannelManagementResult): string {
  return result.reason !== undefined && result.reason.length > 0 ? result.reason : result.code
}
