import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { capitalConditionsDailyFlowPolicy } from '../../../contracts/intelligenceQueryContracts'

import type { StablecoinCapitalSnapshot } from './stablecoinCapitalParser'

export const stablecoinCapitalCurrentStatePolicy = Object.freeze({
  /** 2：`dailyFlows` 的每一行多了 `totalUsd`（当日总供给）；1 版读出来的行算不出百分比分母，按迁移处理。 */
  schemaVersion: 2,
  sourceId: 'defillama-stablecoins',
  maximumSnapshotBytes: 4 * 1024,
  maximumHealthBytes: 4 * 1024,
  maximumStateBytes: 256 * 1024,
  maximumAtomicDiskBytes: 512 * 1024,
  maximumCounter: Number.MAX_SAFE_INTEGER,
  // The edition freezes at its 08:00 Beijing cutoff (00:00Z) and is generated hours later, so a
  // 24-poll window (four hours at ten-minute cadence) has already rolled past the cutoff. History
  // is therefore kept by age, not by count: it covers the cutoff-to-generation gap with room for a
  // late run. Past the dense span the series is thinned to one point per hour; the dense span keeps
  // every poll. The physical horizon is the coverage plus one thinning bucket, because bucket
  // thinning keeps a bucket's latest point and would otherwise end the series up to an hour short of
  // the coverage. Both layers are capped and byte-trimmed so the file stays far inside
  // `maximumStateBytes`.
  historyCoverageMs: 30 * 60 * 60 * 1_000,
  historyDenseMs: 8 * 60 * 60 * 1_000,
  historyDenseMaximumEntries: 60,
  maximumHistoryEntries: 96,
  historyThinningMs: 60 * 60 * 1_000,
  historyByteBudget: 256 * 1024 - 8 * 1024
})

export type CapitalConditionsSnapshotState = Readonly<StablecoinCapitalSnapshot & {
  observedAt: string
  verifiedAt: string
}>

export type CapitalConditionsCurrentHealth = Readonly<{
  status: 'healthy' | 'degraded'
  lastAttemptAt: string
  lastSuccessAt?: string
  consecutiveFailures: number
  snapshotReplaceCount: number
  snapshotNoWriteCount: number
  rejectionCount: number
  responseBodyTooLargeCount: number
}>

export type CapitalConditionsCurrentState = Readonly<{
  schemaVersion: typeof stablecoinCapitalCurrentStatePolicy.schemaVersion
  snapshot?: CapitalConditionsSnapshotState
  history?: readonly CapitalConditionsSnapshotState[]
  health: CapitalConditionsCurrentHealth
}>

export type CapitalConditionsStateStorage = {
  read: () => Promise<CapitalConditionsCurrentState | null>
  write: (state: CapitalConditionsCurrentState) => Promise<void>
}

export type CapitalConditionsCurrentStateStore = ReturnType<typeof createCapitalConditionsCurrentStateStore>

export function createCapitalConditionsCurrentStateStore(deps: {
  storage: CapitalConditionsStateStorage
  /**
   * 装配层注进来的日志出口。**别用 `console.warn`**：主进程的 JSON 日志（app.log）只收这条通道，
   * `console.warn` 走 stdout——开发时在终端里、打包后直接丢。日历线吃过这个亏：写着「加了留痕」，
   * 打包后按关键词在 app.log 里 0 条命中。
   */
  log?: (level: 'warn', event: string, fields?: Record<string, unknown>) => void
}) {
  let cached: CapitalConditionsCurrentState | undefined
  let readFailed = false

  /**
   * 旧版状态被丢掉时必须留痕：整块数一夜之间空掉、历史也归零，事后只有这一条能把「升级丢的」与
   * 「真没采到」分开。只在这里报一次——`current()` 有缓存，不会每次读都重复。
   */
  function reportDroppedState(stored: CapitalConditionsCurrentState): void {
    if (deps.log === undefined || stored.schemaVersion === stablecoinCapitalCurrentStatePolicy.schemaVersion) return
    deps.log('warn', 'capital-conditions.state-version-dropped', {
      storedSchemaVersion: stored.schemaVersion,
      schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion,
      droppedSnapshot: stored.snapshot !== undefined,
      droppedHistoryEntries: stored.history?.length ?? 0,
      reason: 'schema-1 rows carry no daily supply, so the percentage denominator cannot be re-based'
    })
  }

  async function current(): Promise<CapitalConditionsCurrentState> {
    if (cached) return cached
    try {
      const stored = await deps.storage.read()
      if (stored) reportDroppedState(stored)
      cached = migrateStoredState(stored)
    } catch {
      readFailed = true
      cached = emptyState()
    }
    return cached
  }

  async function replace(next: CapitalConditionsCurrentState): Promise<boolean> {
    const trimmed = trimHistoryToBudget(next)
    if (readFailed || !isSafeState(trimmed)) return false
    try {
      await deps.storage.write(trimmed)
      cached = trimmed
      return true
    } catch {
      return false
    }
  }

  return {
    async read() {
      const state = await current()
      if (readFailed) throw new Error('capital conditions current state is unreadable')
      return state.snapshot ? state : null
    },
    async readHistory() {
      const state = await current()
      if (readFailed) throw new Error('capital conditions current state is unreadable')
      return state.history ?? []
    },
    async readHealth() {
      const state = await current()
      if (readFailed) throw new Error('capital conditions current state is unreadable')
      return state.health
    },
    async recordSuccess(input: { snapshot: StablecoinCapitalSnapshot; verifiedAt: string }): Promise<{ state: 'updated' | 'unchanged' | 'unavailable' }> {
      if (!isCanonicalUtcMillis(input.verifiedAt) || !isSnapshot(input.snapshot)) return { state: 'unavailable' }
      const previous = await current()
      const changed = !previous.snapshot || !sameCanonicalSnapshot(previous.snapshot, input.snapshot)
      const snapshot = Object.freeze({
        ...input.snapshot,
        observedAt: changed ? input.verifiedAt : previous.snapshot!.observedAt,
        verifiedAt: input.verifiedAt
      })
      const next = Object.freeze({
        schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion,
        snapshot,
        // A state written before history existed still holds the last known point; seeding it keeps
        // that point visible to a cutoff query instead of dropping it on the first new poll.
        history: retainHistory([...(previous.history ?? (previous.snapshot ? [previous.snapshot] : [])), snapshot], input.verifiedAt),
        health: Object.freeze({
          status: 'healthy' as const,
          lastAttemptAt: input.verifiedAt,
          lastSuccessAt: input.verifiedAt,
          consecutiveFailures: 0,
          snapshotReplaceCount: increment(previous.health.snapshotReplaceCount, changed),
          snapshotNoWriteCount: increment(previous.health.snapshotNoWriteCount, !changed),
          rejectionCount: previous.health.rejectionCount,
          responseBodyTooLargeCount: previous.health.responseBodyTooLargeCount
        })
      })
      return await replace(next) ? { state: changed ? 'updated' : 'unchanged' } : { state: 'unavailable' }
    },
    async recordFailure(input: { attemptedAt: string; bodyTooLarge?: boolean }): Promise<{ state: 'updated' | 'unavailable' }> {
      if (!isCanonicalUtcMillis(input.attemptedAt)) return { state: 'unavailable' }
      const previous = await current()
      const next = Object.freeze({
        schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion,
        ...(previous.snapshot ? { snapshot: previous.snapshot } : {}),
        ...(previous.history ? { history: previous.history } : {}),
        health: Object.freeze({
          status: 'degraded' as const,
          lastAttemptAt: input.attemptedAt,
          ...(previous.health.lastSuccessAt ? { lastSuccessAt: previous.health.lastSuccessAt } : {}),
          consecutiveFailures: increment(previous.health.consecutiveFailures, true),
          snapshotReplaceCount: previous.health.snapshotReplaceCount,
          snapshotNoWriteCount: previous.health.snapshotNoWriteCount,
          rejectionCount: increment(previous.health.rejectionCount, true),
          responseBodyTooLargeCount: increment(previous.health.responseBodyTooLargeCount, input.bodyTooLarge === true)
        })
      })
      return await replace(next) ? { state: 'updated' } : { state: 'unavailable' }
    }
  }
}

export function createInMemoryCapitalConditionsStateStorage(initial?: CapitalConditionsCurrentState): CapitalConditionsStateStorage {
  let state = initial ? structuredClone(initial) : null
  return {
    async read() { return state ? structuredClone(state) : null },
    async write(next) { state = structuredClone(next) }
  }
}

export function createCapitalConditionsStateJsonStorage(filePath: string): CapitalConditionsStateStorage {
  const temporaryPath = `${filePath}.next`
  return {
    async read() {
      try {
        return JSON.parse(await readFile(filePath, 'utf8')) as CapitalConditionsCurrentState
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        return null
      }
    },
    async write(state) {
      const body = `${JSON.stringify(state)}\n`
      if (Buffer.byteLength(body, 'utf8') > stablecoinCapitalCurrentStatePolicy.maximumStateBytes) {
        throw new Error('capital conditions state exceeds budget')
      }
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(temporaryPath, body, 'utf8')
      await rename(temporaryPath, filePath)
    }
  }
}

/**
 * 旧版状态迁移：只留健康计数，快照与历史丢掉。
 *
 * 1 版的行只有净流、没有每日总供给，换算不出「窗口起点那天的供给」这个分母；继续显示旧口径的数就是
 * 把两套口径混在一张表里。丢掉之后下一次成功采集（≤10 分钟）就会按新口径重建，读侧也不会读到半截。
 */
function migrateStoredState(state: CapitalConditionsCurrentState | null): CapitalConditionsCurrentState {
  if (!state) return emptyState()
  if (state.schemaVersion === stablecoinCapitalCurrentStatePolicy.schemaVersion) return state
  return Object.freeze({ schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion, health: state.health })
}

function emptyState(): CapitalConditionsCurrentState {
  return Object.freeze({
    schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion,
    health: Object.freeze({
      status: 'healthy' as const,
      lastAttemptAt: '1970-01-01T00:00:00.000Z',
      consecutiveFailures: 0,
      snapshotReplaceCount: 0,
      snapshotNoWriteCount: 0,
      rejectionCount: 0,
      responseBodyTooLargeCount: 0
    })
  })
}

/**
 * History retained by age instead of entry count.
 *
 * Every point inside the dense span is kept (so the cutoff usually lands on a ten-minute point);
 * older points collapse to one per bucket, keeping the latest point in it so the series never ends
 * before an instant it could answer. Entries without a canonical `verifiedAt`, in the future, or
 * older than the retention horizon are dropped. Both layers are capped; overflowing dense entries
 * fall through to the bucketed layer instead of being discarded, which preserves coverage.
 */
function retainHistory(history: readonly CapitalConditionsSnapshotState[], now: string): readonly CapitalConditionsSnapshotState[] {
  const nowMs = Date.parse(now)
  const seen = new Set<string>()
  const ascending = history
    .filter((entry) => {
      const at = Date.parse(entry.verifiedAt)
      if (!Number.isFinite(at) || at > nowMs || nowMs - at > stablecoinCapitalCurrentStatePolicy.historyCoverageMs + stablecoinCapitalCurrentStatePolicy.historyThinningMs || seen.has(entry.verifiedAt)) return false
      seen.add(entry.verifiedAt)
      return true
    })
    .sort((left, right) => left.verifiedAt.localeCompare(right.verifiedAt))
  const denseFloor = nowMs - stablecoinCapitalCurrentStatePolicy.historyDenseMs
  const buckets = new Set<number>()
  const retained: CapitalConditionsSnapshotState[] = []
  let denseCount = 0
  for (let index = ascending.length - 1; index >= 0; index -= 1) {
    const entry = ascending[index]!
    const at = Date.parse(entry.verifiedAt)
    if (at >= denseFloor && denseCount < stablecoinCapitalCurrentStatePolicy.historyDenseMaximumEntries) {
      denseCount += 1
      retained.push(entry)
      continue
    }
    const bucket = Math.floor(at / stablecoinCapitalCurrentStatePolicy.historyThinningMs)
    if (buckets.has(bucket)) continue
    buckets.add(bucket)
    retained.push(entry)
  }
  retained.reverse()
  if (retained.length > stablecoinCapitalCurrentStatePolicy.maximumHistoryEntries) {
    retained.splice(0, retained.length - stablecoinCapitalCurrentStatePolicy.maximumHistoryEntries)
  }
  return Object.freeze(retained)
}

/** Drop the oldest retained points until the encoded state fits the history budget. */
function trimHistoryToBudget(state: CapitalConditionsCurrentState): CapitalConditionsCurrentState {
  const history = state.history
  if (!history || history.length === 0) return state
  const withoutHistory = Buffer.byteLength(JSON.stringify({ ...state, history: [] }), 'utf8')
  const costs = history.map((entry) => Buffer.byteLength(JSON.stringify(entry), 'utf8') + 1)
  let total = withoutHistory + costs.reduce((sum, cost) => sum + cost, 0)
  let keepFrom = 0
  while (keepFrom < costs.length && total > stablecoinCapitalCurrentStatePolicy.historyByteBudget) {
    total -= costs[keepFrom]!
    keepFrom += 1
  }
  if (keepFrom === 0) return state
  return Object.freeze({ ...state, history: Object.freeze(history.slice(keepFrom)) })
}

function sameCanonicalSnapshot(previous: CapitalConditionsSnapshotState, next: StablecoinCapitalSnapshot): boolean {
  return previous.coreCurrentUsd === next.coreCurrentUsd &&
    previous.change1dUsd === next.change1dUsd &&
    previous.change1dPercent === next.change1dPercent &&
    JSON.stringify(previous.dailyFlows ?? []) === JSON.stringify(next.dailyFlows ?? []) &&
    previous.change7dUsd === next.change7dUsd &&
    previous.change7dPercent === next.change7dPercent &&
    previous.change30dUsd === next.change30dUsd &&
    previous.change30dPercent === next.change30dPercent
}

function increment(value: number, shouldIncrement: boolean): number {
  return shouldIncrement ? Math.min(value + 1, stablecoinCapitalCurrentStatePolicy.maximumCounter) : value
}

function isSnapshot(value: StablecoinCapitalSnapshot): boolean {
  return [
    value.coreCurrentUsd,
    value.change1dUsd,
    value.change1dPercent,
    value.change7dUsd,
    value.change7dPercent,
    value.change30dUsd,
    value.change30dPercent
  ].every((value) => value === undefined || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER)) &&
    (value.dailyFlows === undefined || isDailyFlows(value.dailyFlows))
}

function isDailyFlows(value: readonly { tradingDate: string; netFlowUsd: number; totalUsd: number }[]): boolean {
  if (!Array.isArray(value) || value.length > capitalConditionsDailyFlowPolicy.maximumRows) return false
  let previous: string | undefined
  for (const row of value) {
    const instant = typeof row?.tradingDate === 'string' ? Date.parse(`${row.tradingDate}T00:00:00.000Z`) : NaN
    if (!row || typeof row !== 'object' || Object.getOwnPropertyNames(row).length !== 3 || typeof row.tradingDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.tradingDate) || !Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== row.tradingDate || typeof row.netFlowUsd !== 'number' || !Number.isFinite(row.netFlowUsd) || Object.is(row.netFlowUsd, -0) ||
      typeof row.totalUsd !== 'number' || !Number.isFinite(row.totalUsd) || row.totalUsd <= 0) return false
    if (previous && instant - Date.parse(`${previous}T00:00:00.000Z`) !== capitalConditionsDailyFlowPolicy.dayMilliseconds) return false
    previous = row.tradingDate
  }
  return true
}

function isSafeState(state: CapitalConditionsCurrentState): boolean {
  const snapshotBytes = state.snapshot ? Buffer.byteLength(JSON.stringify(state.snapshot), 'utf8') : 0
  const healthBytes = Buffer.byteLength(JSON.stringify(state.health), 'utf8')
  const stateBytes = Buffer.byteLength(JSON.stringify(state), 'utf8')
  return snapshotBytes <= stablecoinCapitalCurrentStatePolicy.maximumSnapshotBytes &&
    healthBytes <= stablecoinCapitalCurrentStatePolicy.maximumHealthBytes &&
    stateBytes <= stablecoinCapitalCurrentStatePolicy.maximumStateBytes &&
    stateBytes * 2 <= stablecoinCapitalCurrentStatePolicy.maximumAtomicDiskBytes
}

function isCanonicalUtcMillis(value: string): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}
