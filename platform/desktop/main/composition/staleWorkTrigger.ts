/**
 * 死账触发点（2026-12-12 用户定：产品读账 → 递给祖师爷 → 它调 update_work_status 写终态）。
 *
 * 三件事在这里：
 * 1. 产品 bootstrap 注入一个**只读** reader（返回清单条数与交给祖师爷的一问）；
 * 2. 两个触发点：应用启动完成后一次、祖师爷频道回合后（距上次检查 ≥1 小时）；
 * 3. **没有死账行就不调用**（省一次模型调用）；「1 小时内不重复」由模块记住上次检查时刻。
 *
 * 只读那一半在 `staleWorkSweep.ts`（产品侧）；这里不碰任何 store。
 */
export const STALE_WORK_CHECK_INTERVAL_MS = 60 * 60 * 1000

export type StaleWorkReader = () => Readonly<{ count: number; goal: string }>

let reader: StaleWorkReader | null = null
let lastCheckAt: number | undefined

export function setStaleWorkReader(next: StaleWorkReader | null): void {
  reader = next
}

/** 只给用例用：清掉 reader 与上次检查时刻（避免用例之间互相影响）。 */
export function resetStaleWorkTriggerForTest(): void {
  reader = null
  lastCheckAt = undefined
}

export type StaleWorkCheckOutcome =
  | 'triggered'
  | 'no-reader'
  | 'no-rows'
  | 'skipped-recent'
  | 'ask-unavailable'

export async function runStaleWorkCheck(input: Readonly<{
  ask: ((goal: string) => Promise<unknown>) | null
  now?: number
  force?: boolean
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): Promise<StaleWorkCheckOutcome> {
  const now = input.now ?? Date.now()
  if (!input.force && lastCheckAt !== undefined && now - lastCheckAt < STALE_WORK_CHECK_INTERVAL_MS) {
    input.log?.('stale-work-skipped-recent', { lastCheckAt })
    return 'skipped-recent'
  }
  if (reader === null) return 'no-reader'
  const found = reader()
  lastCheckAt = now
  if (found.count === 0) {
    input.log?.('stale-work-none', {})
    return 'no-rows'
  }
  if (input.ask === null) {
    input.log?.('stale-work-ask-unavailable', { count: found.count })
    return 'ask-unavailable'
  }
  try {
    await input.ask(found.goal)
    input.log?.('stale-work-triggered', { count: found.count })
    return 'triggered'
  } catch (error) {
    input.log?.('stale-work-trigger-failed', { count: found.count, message: error instanceof Error ? error.message : String(error) })
    return 'ask-unavailable'
  }
}
