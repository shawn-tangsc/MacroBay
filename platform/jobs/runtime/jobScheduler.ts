import type { JobDefinition } from '../contracts/jobTypes'
import { computeNextCronRunAt } from './jobCronSchedule'

export type SchedulerDependencies = {
  enqueue: (definition: JobDefinition) => Promise<void>
  isLocked?: (concurrencyKey: string) => boolean
  /**
   * 这个作业**最近一次完成**的时刻（ISO，来自落盘记录）；`null` = 从未完成过。
   *
   * `lastComplete` 的重挂以它为准，而不是「注册的此刻」：否则重启比间隔更频繁的机器上，
   * 每次启动都把到期时刻往后推一个间隔，这个作业永远轮不到。投影（`jobScheduleView`）用的是
   * 同一个公式，两处必须给同一个答案。
   */
  lastCompletedAt?: (definitionId: string) => string | null
  /**
   * 这个作业还有排队中/运行中的运行：现在不补排。
   *
   * 它结束时 `notifyRunCompleted` 会按完成时刻重挂；此刻再补一次，就是同一间隔里的第二次运行
   * （开关切换时重复 `setSchedule` 会正好撞上这个窗口）。
   */
  hasActiveRun?: (definitionId: string) => boolean
}

export type JobScheduler = {
  setSchedule: (definition: JobDefinition) => void
  removeSchedule: (definitionId: string) => void
  triggerManual: (definitionId: string) => Promise<void>
  triggerStartup: (definitionId: string) => Promise<void>
  notifyRunCompleted: (definitionId: string) => void
  stopAll: () => void
}

type ScheduledEntry = {
  definition: JobDefinition
  timer?: ReturnType<typeof setInterval>
  timeout?: ReturnType<typeof setTimeout>
}

export function createJobScheduler(deps: SchedulerDependencies): JobScheduler {
  const schedules = new Map<string, ScheduledEntry>()

  return {
    setSchedule(definition) {
      const existing = schedules.get(definition.id)
      if (existing?.timer) clearInterval(existing.timer)
      if (existing?.timeout) clearTimeout(existing.timeout)

      const entry: ScheduledEntry = { definition }
      if (definition.trigger.kind === 'interval' && definition.trigger.anchor === 'lastStart') {
        entry.timer = setInterval(() => {
          void maybeEnqueueInterval(definition, deps)
        }, definition.trigger.intervalMs)
      } else if (definition.trigger.kind === 'interval' && definition.trigger.anchor === 'lastComplete') {
        // `lastComplete` 的链要有人起头，但起头的时刻不是「现在」，而是**上次完成 + 间隔**。
        // 按「现在 + 间隔」起头会把历史当成不存在：重启越频繁，到期越往后推，直到永远不跑。
        armLastCompleteTimeout(definition, entry, deps)
      } else if (definition.trigger.kind === 'cron') {
        scheduleCronTimeout(definition.id, entry, Date.now(), deps)
      }

      schedules.set(definition.id, entry)
    },
    removeSchedule(definitionId) {
      const entry = schedules.get(definitionId)
      if (entry?.timer) clearInterval(entry.timer)
      if (entry?.timeout) clearTimeout(entry.timeout)
      schedules.delete(definitionId)
    },
    async triggerManual(definitionId) {
      const definition = schedules.get(definitionId)?.definition
      if (!definition) throw new Error(`Unknown job definition "${definitionId}".`)
      await deps.enqueue(definition)
    },
    async triggerStartup(definitionId) {
      const definition = schedules.get(definitionId)?.definition
      if (!definition || definition.trigger.kind !== 'startup') {
        throw new Error(`Startup trigger is not configured for "${definitionId}".`)
      }
      await deps.enqueue(definition)
    },
    notifyRunCompleted(definitionId) {
      const entry = schedules.get(definitionId)
      const definition = entry?.definition
      if (!definition || definition.trigger.kind !== 'interval') return
      if (definition.trigger.anchor !== 'lastComplete') return

      if (entry?.timeout) clearTimeout(entry.timeout)
      entry.timeout = setTimeout(() => {
        void maybeEnqueueInterval(definition, deps)
      }, definition.trigger.intervalMs)
      schedules.set(definitionId, entry)
    },
    stopAll() {
      for (const entry of schedules.values()) {
        if (entry.timer) clearInterval(entry.timer)
        if (entry.timeout) clearTimeout(entry.timeout)
      }
      schedules.clear()
    }
  }
}

/**
 * `lastComplete` 的下一次触发：**上次完成 + 间隔**，已经过期就立即补一次。
 *
 * 逾期多久都只补一轮：那是「欠着的那一轮」，不是把漏掉的每一轮重放（几天没开机会变成几百次
 * 并发采集）。没有历史（从未完成过）时才从此刻起算一个间隔。
 */
function armLastCompleteTimeout(definition: JobDefinition, entry: ScheduledEntry, deps: SchedulerDependencies): void {
  if (definition.trigger.kind !== 'interval') return
  if (entry.timeout) clearTimeout(entry.timeout)
  const nowMs = Date.now()
  // 已经有一轮在跑/排队：不补排。它完成时 `notifyRunCompleted` 会重挂，这里再排就是第二次运行。
  if (deps.hasActiveRun?.(definition.id) === true) {
    entry.timeout = undefined
    return
  }
  const lastCompletedMs = readLastCompletedMs(deps, definition.id)
  const dueAtMs = lastCompletedMs === null
    ? nowMs + definition.trigger.intervalMs
    : lastCompletedMs + definition.trigger.intervalMs
  scheduleLastCompleteFire(definition, entry, deps, cronTimerDelayMs(dueAtMs, nowMs))
}

function scheduleLastCompleteFire(
  definition: JobDefinition,
  entry: ScheduledEntry,
  deps: SchedulerDependencies,
  delayMs: number
): void {
  entry.timeout = setTimeout(() => {
    void fireLastCompleteInterval(definition, entry, deps)
  }, delayMs)
}

async function fireLastCompleteInterval(
  definition: JobDefinition,
  entry: ScheduledEntry,
  deps: SchedulerDependencies
): Promise<void> {
  if (definition.trigger.kind !== 'interval') return
  if (definition.concurrencyKey && deps.isLocked?.(definition.concurrencyKey) === true) {
    // 撞上并发锁：这一轮进不了队列，但链不能断——一个间隔后再看。
    // 立刻重试就是空转；断链则是这个作业从此再也不跑（和「重启把到期推后」同一类后果）。
    scheduleLastCompleteFire(definition, entry, deps, definition.trigger.intervalMs)
    return
  }
  await deps.enqueue(definition)
}

/** 落盘记录里那次完成的时刻；缺失或不可解析都按 `null`（从未完成过）处理。 */
function readLastCompletedMs(deps: SchedulerDependencies, definitionId: string): number | null {
  const iso = deps.lastCompletedAt?.(definitionId) ?? null
  if (iso === null) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

async function maybeEnqueueInterval(definition: JobDefinition, deps: SchedulerDependencies): Promise<void> {
  if (definition.trigger.kind !== 'interval') return
  if (definition.concurrencyKey && deps.isLocked?.(definition.concurrencyKey)) {
    return
  }
  await deps.enqueue(definition)
}

function scheduleCronTimeout(
  definitionId: string,
  entry: ScheduledEntry,
  startMs: number,
  deps: SchedulerDependencies
): void {
  if (entry.definition.trigger.kind !== 'cron') return
  if (entry.timeout) clearTimeout(entry.timeout)

  const nextRunAtMs = computeNextCronRunAt(
    entry.definition.trigger.expression,
    entry.definition.trigger.timezone,
    startMs
  )
  if (typeof nextRunAtMs !== 'number' || !Number.isFinite(nextRunAtMs)) {
    entry.timeout = undefined
    return
  }

  entry.timeout = setTimeout(() => {
    void handleCronTimeout(definitionId, entry, nextRunAtMs, deps)
  }, cronTimerDelayMs(nextRunAtMs, Date.now()))
}

/**
 * `setTimeout` stores its delay in a 32-bit signed integer: anything above {@link MAX_TIMER_DELAY_MS}
 * is clamped to 1 ms by the runtime. A monthly or yearly cron is further out than that, so handing
 * the raw difference over would fire the job immediately — at the wrong time — and the re-arm below
 * would fire it again and again. Capping the delay turns that into "wake up early, wait for the slot".
 */
export const MAX_TIMER_DELAY_MS = 2_147_483_647

export function cronTimerDelayMs(nextRunAtMs: number, nowMs: number): number {
  return Math.min(MAX_TIMER_DELAY_MS, Math.max(0, nextRunAtMs - nowMs))
}

/**
 * Where the search for the following slot starts after one slot fired.
 *
 * Normally that is a minute past the slot that just ran. If the process was asleep or blocked for
 * longer than the cadence, every slot in between is already missed: replaying them would dispatch
 * hundreds of runs back to back (a five-minute cron after a three-day sleep is 864 runs), so the
 * search restarts at the wake-up time and only one run happens.
 */
export function nextCronSearchStartMs(scheduledAtMs: number, firedAtMs: number): number {
  return Math.max(scheduledAtMs + 60_000, firedAtMs)
}

async function handleCronTimeout(
  definitionId: string,
  entry: ScheduledEntry,
  scheduledAtMs: number,
  deps: SchedulerDependencies
): Promise<void> {
  if (entry.definition.trigger.kind !== 'cron') return
  const firedAtMs = Date.now()
  if (firedAtMs < scheduledAtMs) {
    // Woke at the delay cap, not at the slot: re-arm for the same slot and enqueue nothing.
    scheduleCronTimeout(definitionId, entry, scheduledAtMs, deps)
    return
  }
  await maybeEnqueueCron(entry.definition, deps)
  scheduleCronTimeout(definitionId, entry, nextCronSearchStartMs(scheduledAtMs, Date.now()), deps)
}


async function maybeEnqueueCron(definition: JobDefinition, deps: SchedulerDependencies): Promise<void> {
  if (definition.trigger.kind !== 'cron') return
  if (definition.concurrencyKey && deps.isLocked?.(definition.concurrencyKey)) {
    return
  }
  await deps.enqueue(definition)
}
