import {
  attemptResumeChannel,
  recordResumeFailure,
  type ChannelStartupResumeDeps
} from './channelStartupResume'

/**
 * 启动恢复退避**用尽之后**的慢重试（2026-12-15 事故的直接修法）。
 *
 * 那天 20:07 启动，系统代理是真的没生效：代理客户端 20:00:57 退出、20:09:25 才回来，
 * 我们 20:07:35–20:09:02 试了 5 次全部 `telegram-network-unavailable`（摘要 proxy=DIRECT），
 * 退避在 20:09:02 用尽，**离代理回来只差 23 秒**；此后没有任何一条路径再试，
 * 运行代际整晚 `inactive`，手机推送一条都出不去，直到读者 22:00 自己重启。
 *
 * 所以启动窗口那 46 秒的快速退避不再承担「唯一一次机会」：用尽后保留开启意图（这一点原来就对），
 * 由这个后台作业按 1 分 → 2 分 → 5 分 → 10 分 → 15 分的节奏继续试，**上限 15 分钟、不再延长**。
 * 三条边界：
 * - 只在读者**开启意图还在**（`requested_enabled=1` 且没有 active 代际）时才试，读者一关就停；
 * - 每次只做一次尝试，不在作业里等；确定性失败（凭据没了/频道没了）照旧停用，不无限打；
 * - 代理从「直连」变成「有代理」的那一刻直接提前到点，不用等到下一个退避刻度——
 *   这正是这次事故要覆盖的「网络或代理恢复时重试」。
 *
 * 这不是网络抖动的通用兜底：运行中的连接断了由各 adapter 自己的重连链负责（`ChannelRuntimeSupervisor`），
 * 这里只补「启动那一刻没连上、之后一直没人再看一眼」这一段。
 */
export const CHANNEL_RESUME_LATE_RETRY_DELAYS_MS: readonly number[] = [60_000, 120_000, 300_000, 600_000, 900_000]

/** 作业驱动的一次 tick 的间隔：要小于最小退避，否则「一分钟后再试」会退化成两分钟。 */
export const CHANNEL_RESUME_LATE_RETRY_TICK_MS = 60_000

export type ChannelLateResumeDeps = ChannelStartupResumeDeps & {
  /** 这次请求实际会走哪条代理（`PROXY host:port` / `DIRECT` / `unknown`）。只用作「代理回来了」的判据。 */
  describeProxy?: () => Promise<string>
  /** 与 `now()` 同一份时间的毫秒时钟；测试注入，生产用 `Date.now`。 */
  nowMs?: () => number
  /** 覆盖退避（测试用；生产用 `CHANNEL_RESUME_LATE_RETRY_DELAYS_MS`）。 */
  delaysMs?: readonly number[]
  /** 真的起来了：给日志留一句「晚重试救回来了」，不写库（运行日志已由 runtime 自己写）。 */
  onRecovered?: (input: { channelId: string; attempts: number }) => void
}

export type ChannelLateResume = {
  /** 一次作业 tick：到点的才试，没到点的一条请求都不发。 */
  run: () => Promise<void>
  /** 还有几条在等重试（作业里据此决定要不要打日志）。 */
  pendingCount: () => number
}

type Entry = { attempts: number; nextDueAt: number; lastCode: string | null }

export function createChannelLateResume(deps: ChannelLateResumeDeps): ChannelLateResume {
  const nowMs = deps.nowMs ?? (() => Date.now())
  const delays = deps.delaysMs ?? CHANNEL_RESUME_LATE_RETRY_DELAYS_MS
  const state = new Map<string, Entry>()
  // 上一次看到的代理答案。只在「DIRECT → 有代理」这个方向提前，反向不提前：
  // 代理刚死的时候立刻重试只会再失败一次。
  let lastProxy: string | null = null

  function delayAt(attempts: number): number {
    const index = Math.min(Math.max(attempts, 1) - 1, delays.length - 1)
    return delays[index]!
  }

  async function proxyCameBack(): Promise<boolean> {
    if (deps.describeProxy === undefined) return false
    let probe: string
    try {
      probe = await deps.describeProxy()
    } catch {
      // 问不出来不是「有代理」：按 unknown 处理，绝不因此提前重试。
      probe = 'unknown'
    }
    const cameBack = lastProxy === 'DIRECT' && probe !== 'DIRECT' && probe !== 'unknown'
    lastProxy = probe
    return cameBack
  }

  return {
    pendingCount: () => state.size,
    async run() {
      const intended = new Set(deps.resumableChannelIds())
      // 读者关掉、删掉，或者别的路径已经把它拉起来了：立刻从这份待办里消失，不再试。
      for (const id of [...state.keys()]) {
        if (!intended.has(id)) state.delete(id)
      }
      if (intended.size === 0) return

      const now = nowMs()
      const recovered = await proxyCameBack()
      for (const id of intended) {
        const entry = state.get(id)
        if (entry === undefined) {
          // 启动恢复刚刚试完一整轮：第一次晚重试也等一个间隔，不在同一秒里再打一遍。
          state.set(id, { attempts: 0, nextDueAt: now + delayAt(1), lastCode: null })
          continue
        }
        if (recovered) entry.nextDueAt = now
        if (now < entry.nextDueAt) continue
        // 排队期间读者可能已经手动点起来了：动手前再核一次「它还在这份待办里」，
        // 不然一次 tick 会把别人刚接通的通道重启一遍。
        if (!deps.resumableChannelIds().includes(id)) {
          state.delete(id)
          continue
        }

        const outcome = await attemptResumeChannel(deps, id)
        if (outcome.kind === 'started') {
          state.delete(id)
          deps.onRecovered?.({ channelId: id, attempts: entry.attempts + 1 })
          continue
        }
        if (outcome.kind === 'deterministic') {
          deps.disable({ id, actorId: 'channel-startup' })
          recordResumeFailure(deps, id, outcome.code, entry.attempts + 1, 'disabled')
          state.delete(id)
          continue
        }
        // 瞬时失败：意图仍在，按刻度继续等下一次。
        deps.repository.preserveResumeIntent(id, deps.now())
        entry.attempts += 1
        entry.nextDueAt = now + delayAt(entry.attempts)
        // 同一个原因每 tick 都写一行会把审计刷成噪声；原因变了才落一行，事实不丢、噪声不涨。
        if (entry.lastCode !== outcome.code) {
          entry.lastCode = outcome.code
          recordResumeFailure(deps, id, outcome.code, entry.attempts, 'retry-exhausted')
        }
      }
    }
  }
}
