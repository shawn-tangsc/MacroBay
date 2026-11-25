import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { capitalConditionsDailyFlowPolicy } from '../../../contracts/intelligenceQueryContracts'

import type { StablecoinCapitalSnapshot } from './stablecoinCapitalParser'

/**
 * 稳定币这一行的**口径来源**。切换时要在日志里写清「从哪个口径换到哪个口径」，所以它必须是固定枚举，
 * 不是一句自由文本。
 *
 * - `usdt-usdc-now`：USDT + USDC 两只，取源端 `circulating` 与 `circulatingPrevDay/Week/Month` 三个锚点，
 *   含「此刻」。0.4.5 及之前的行是这么算的。
 * - `all-usd-complete-day`：全部美元稳定币的逐日总供给，只算完整 UTC 日（用户 2026-11-25 定）。
 */
export const capitalBasisPolicy = Object.freeze({
  legacy: 'usdt-usdc-now',
  current: 'all-usd-complete-day'
} as const)

export type CapitalBasis = (typeof capitalBasisPolicy)[keyof typeof capitalBasisPolicy]

/** 口径切换时并排记录的两组数：旧算法**最后一次**、新算法**第一次**。字段与卡片那一行同源。 */
type CapitalBasisReading = Readonly<{
  basis: CapitalBasis
  capturedAt: string
  totalSupplyUsd: number
  change1d?: number
  change7d?: number
  change30d?: number
}>

export const stablecoinCapitalCurrentStatePolicy = Object.freeze({
  /**
   * 3：快照带上 `basis`（口径来源）。2 版之前写下的行没有这个标记，是按 `usdt-usdc-now` 算的——迁移时
   * 先把它们的数记成口径切换的「旧算法最后一次」，再丢掉，等第一个新口径读数来配对。2 版的 `dailyFlows`
   * 行本来就缺每日总供给，同样按迁移处理。
   */
  schemaVersion: 3,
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
  /**
   * 这一份快照是按哪个口径算的。**缺席＝无法证明是新口径**（3 版之前写下的行都没有它），迁移按旧口径处理：
   * 宁可丢一次，也不把两套口径的数混进同一张表。
   */
  basis?: CapitalBasis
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
  /**
   * 迁移时从旧口径快照上抄下来的「旧算法最后一次」，等第一个新口径读数落库时与它配对发一条
   * `MI_CAPITAL_CONDITIONS_BASIS_SWITCH`，发完即销。
   *
   * 为什么必须在迁移那一刻抄：源端的 `circulating` 与三个 prev 锚点是**抓取当时**才成立的数，事后再算
   * 就是编数（产品 2026-11-26：不按天回算旧值）。所以这里存的是事实，不是推算。
   */
  pendingBasisSwitch?: CapitalBasisReading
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
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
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
      reason: 'stored rows predate the per-day supply and the basis marker, so they cannot be re-based on the current basis'
    })
  }

  /**
   * 口径切换的差异记录（判据 4，产品 2026-11-26）。**一次切换只落一条**：触发点是「旧口径那组数第一次
   * 配上新口径读数」，发完即销（`pendingBasisSwitch` 在落盘那一步已经不在状态里了）。
   *
   * **这条记录说的是「口径变了、四个面一起变」，不是「只有卡片变了」。** 卡片、简报、AI 上下文、稳定币
   * 更新通知读的是同一份逐日序列（`contracts/stablecoinDailySeries.ts` 是唯一实现），所以这次切换没有
   * 「哪个面先坏、哪个面还旧」这回事——看到这条就该知道四个面同一刻一起换了，别按「只有卡受影响」去查。
   *
   * `surface: 'card'` 只表示「这组字段取自资金面卡稳定币那一行的五个数（总供给 + 1D/7D/30D）」，是**取数
   * 位置**，不是影响范围；写成一条而不是四个面各一条，是因为只有这一次切换、只有这一组数，四个面没有
   * 第二组数可记。真要按面各记一行，得让简报/AI 两条读路各自带面名，那是另一笔。
   *
   * 缺失的窗口写 `null` 而不是省略：日志要能一眼对齐两组数的形状（30D 不足时新值是 null，不是 0）。
   */
  function reportBasisSwitch(before: CapitalBasisReading, after: CapitalConditionsSnapshotState, capturedAt: string): void {
    if (deps.log === undefined) return
    deps.log('info', 'MI_CAPITAL_CONDITIONS_BASIS_SWITCH', {
      capturedAt,
      surface: 'card',
      oldBasis: before.basis,
      newBasis: capitalBasisPolicy.current,
      old: {
        totalSupplyUsd: before.totalSupplyUsd,
        change1d: before.change1d ?? null,
        change7d: before.change7d ?? null,
        change30d: before.change30d ?? null
      },
      new: {
        totalSupplyUsd: after.coreCurrentUsd,
        change1d: after.change1dUsd ?? null,
        change7d: after.change7dUsd ?? null,
        change30d: after.change30dUsd ?? null
      }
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
        basis: capitalBasisPolicy.current,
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
      // 先落盘（这一步同时把 `pendingBasisSwitch` 销掉），落成功才发差异记录：宁可极端情况下少一条，
      // 也不让同一次切换在每一轮刷新里重复出现。落在写之后的另一个原因：记录里的新数就是刚落库这一份。
      if (!await replace(next)) return { state: 'unavailable' }
      if (previous.pendingBasisSwitch) reportBasisSwitch(previous.pendingBasisSwitch, snapshot, input.verifiedAt)
      return { state: changed ? 'updated' : 'unchanged' }
    },
    async recordFailure(input: { attemptedAt: string; bodyTooLarge?: boolean }): Promise<{ state: 'updated' | 'unavailable' }> {
      if (!isCanonicalUtcMillis(input.attemptedAt)) return { state: 'unavailable' }
      const previous = await current()
      const next = Object.freeze({
        schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion,
        ...(previous.snapshot ? { snapshot: previous.snapshot } : {}),
        ...(previous.history ? { history: previous.history } : {}),
        // 采集失败不该丢掉「旧算法最后一次」这份证据：它是迁移时从盘上抄下来的事实，下一轮成功才配对发。
        ...(previous.pendingBasisSwitch ? { pendingBasisSwitch: previous.pendingBasisSwitch } : {}),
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
 * 旧版状态迁移：快照与历史丢掉，但**先把旧口径那组数抄下来**。
 *
 * 丢掉的理由没变：旧行算不出「窗口起点那天的供给」这个分母（1 版连每日总供给都没有），继续显示就是把
 * 两套口径混在一张表里。抄下来的理由是新加的：口径切换要留一条「旧算法最后一次 vs 新算法第一次」的
 * 差异记录，而旧数只有在迁移这一刻还拿得到——源端锚点是抓取当时才成立的数，事后算不出来。
 *
 * 现在的行没有 `basis` 标记就是旧口径：3 版之前写下的行都是 `usdt-usdc-now`。宁可多丢一次，也不让
 * 一份来路不明的快照继续显示。
 */
function migrateStoredState(state: CapitalConditionsCurrentState | null): CapitalConditionsCurrentState {
  if (!state) return emptyState()
  const legacy = state.snapshot ? legacyBasisReadingOf(state.snapshot) : undefined
  if (state.schemaVersion === stablecoinCapitalCurrentStatePolicy.schemaVersion && state.snapshot?.basis === capitalBasisPolicy.current) return state
  return Object.freeze({
    schemaVersion: stablecoinCapitalCurrentStatePolicy.schemaVersion,
    health: state.health,
    ...(legacy === undefined ? {} : { pendingBasisSwitch: legacy })
  })
}

/** 一份旧口径快照能提供的「旧算法最后一次」。拿不到完整的一组就不造：缺的字段就不出现，不填 0。 */
function legacyBasisReadingOf(snapshot: CapitalConditionsSnapshotState): CapitalBasisReading | undefined {
  if (snapshot.basis === capitalBasisPolicy.current) return undefined
  const totalSupplyUsd = snapshot.coreCurrentUsd
  if (typeof totalSupplyUsd !== 'number' || !Number.isFinite(totalSupplyUsd)) return undefined
  const capturedAt = typeof snapshot.verifiedAt === 'string' ? snapshot.verifiedAt : undefined
  if (capturedAt === undefined) return undefined
  return Object.freeze({
    basis: capitalBasisPolicy.legacy,
    capturedAt,
    totalSupplyUsd,
    ...(snapshot.change1dUsd === undefined ? {} : { change1d: snapshot.change1dUsd }),
    ...(snapshot.change7dUsd === undefined ? {} : { change7d: snapshot.change7dUsd }),
    ...(snapshot.change30dUsd === undefined ? {} : { change30d: snapshot.change30dUsd })
  })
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
