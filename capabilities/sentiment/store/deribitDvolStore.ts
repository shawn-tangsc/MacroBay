import type { JsonFileStorage } from '@platform/storage/jsonFileStorage'

import type { DvolIndex, DvolSnapshot } from '../contracts/dvolContracts'

/**
 * DVOL 的落库（用户 2026-12-13：DVOL 只有实时读数、页面上看不到它）。
 *
 * 三条边界：
 * - **一天一个点**：同一 UTC 日再采到就替换，不追加第二行；`observedAt` 是采集时刻，
 *   页面上的「截至」用它。
 * - **缺就是没有行**：这一轮没读到那条腿，不写 0、不沿用前一天，也不把实时值当收盘。
 * - **最新一条是什么时刻**答得出：`lastAttemptAt` / `lastSuccessAt` / `consecutiveFailures` 都在状态里。
 */
export type DvolStorePoint = Readonly<{
  index: DvolIndex
  /** 采集时刻所属的 UTC 日（不是采集时刻本身）。 */
  day: string
  /** 采集时刻（ISO）。 */
  observedAt: string
  value: number
}>

export type DvolStoreState = Readonly<{
  schemaVersion: 1
  /** 每个指数每天一条，最多保留 `retentionDays` 天。新的在前不是约束：读取按指数取最新。 */
  points: readonly DvolStorePoint[]
  lastAttemptAt?: string
  lastSuccessAt?: string
  consecutiveFailures: number
}>

export const EMPTY_DVOL_STORE: DvolStoreState = Object.freeze({
  schemaVersion: 1 as const,
  points: Object.freeze([]) as readonly DvolStorePoint[],
  consecutiveFailures: 0
})

/** DVOL 日点的保留期：一年够画任何窗口，也不至于让文件无限长。 */
export const DVOL_RETENTION_DAYS = 400

export type DvolPointStore = Readonly<{
  load: () => Promise<void>
  /** 某个指数最新一天的点；还没有就是 `undefined`（不补 0）。 */
  readLatest: (index: DvolIndex) => DvolStorePoint | undefined
  /** 某个指数的全部日点，按 UTC 日由旧到新；没有就是空数组（不补点）。 */
  readSeries: (index: DvolIndex) => readonly DvolStorePoint[]
  /** 这一轮读到的腿：按天替换，写成功后 `lastSuccessAt` 更新。 */
  recordSnapshot: (snapshot: Extract<DvolSnapshot, { state: 'available' }>) => Promise<void>
  /** 这一轮两条腿都没读到：只更新失败计数与尝试时刻，不动数据。 */
  recordFailure: (input: { at: string; failureCode: string }) => Promise<void>
  readState: () => DvolStoreState
}>

/** 采集时刻 → UTC 日标签。 */
export function utcDayOf(observedAt: string): string {
  return observedAt.slice(0, 10)
}

function normalizeState(value: unknown): DvolStoreState {
  const record = value as Partial<DvolStoreState> | undefined
  if (record === undefined || record === null || record.schemaVersion !== 1 || !Array.isArray(record.points)) return EMPTY_DVOL_STORE
  const points: DvolStorePoint[] = []
  for (const entry of record.points) {
    const point = entry as Partial<DvolStorePoint>
    if (point.index !== 'BTC' && point.index !== 'ETH') continue
    if (typeof point.day !== 'string' || typeof point.observedAt !== 'string') continue
    if (typeof point.value !== 'number' || !Number.isFinite(point.value) || point.value <= 0) continue
    points.push({ index: point.index, day: point.day, observedAt: point.observedAt, value: point.value })
  }
  return {
    schemaVersion: 1,
    points,
    ...(typeof record.lastAttemptAt === 'string' ? { lastAttemptAt: record.lastAttemptAt } : {}),
    ...(typeof record.lastSuccessAt === 'string' ? { lastSuccessAt: record.lastSuccessAt } : {}),
    consecutiveFailures: typeof record.consecutiveFailures === 'number' && record.consecutiveFailures >= 0 ? record.consecutiveFailures : 0
  }
}

/** 保留期：按日切掉最老的，避免文件无限增长。 */
function trim(points: readonly DvolStorePoint[], today: string): readonly DvolStorePoint[] {
  const cutoff = new Date(`${today}T00:00:00.000Z`)
  cutoff.setUTCDate(cutoff.getUTCDate() - DVOL_RETENTION_DAYS)
  const cutoffDay = cutoff.toISOString().slice(0, 10)
  return points.filter(point => point.day >= cutoffDay)
}

/**
 * 文件存储：与偏斜那个 JSON 存储同一套（`createJsonFileStorage`）。
 * 读不出来是「读不到」，不是「没有」——上层据此回 `unavailable`，不回空序列。
 */
export function createDvolPointStore(deps: {
  storage: JsonFileStorage<DvolStoreState>
}): DvolPointStore {
  const { storage } = deps
  let state: DvolStoreState = EMPTY_DVOL_STORE
  let loaded = false

  async function load(): Promise<void> {
    if (loaded) return
    try {
      state = normalizeState(await storage.read())
    } catch {
      // 读坏的文件不许覆盖：保持空状态并让读取口回 unavailable（抛给调用方）。
      state = EMPTY_DVOL_STORE
      loaded = true
      throw new Error('dvol-store-unreadable')
    }
    loaded = true
  }

  async function persist(next: DvolStoreState): Promise<void> {
    await storage.write(next)
    state = next
  }

  return Object.freeze({
    load,
    readLatest(index: DvolIndex): DvolStorePoint | undefined {
      let latest: DvolStorePoint | undefined
      for (const point of state.points) {
        if (point.index !== index) continue
        if (latest === undefined || point.day > latest.day) latest = point
      }
      return latest
    },
    readSeries(index: DvolIndex): readonly DvolStorePoint[] {
      return state.points
        .filter(point => point.index === index)
        .sort((left, right) => (left.day < right.day ? -1 : left.day > right.day ? 1 : 0))
    },
    async recordSnapshot(snapshot) {
      const days = new Set(snapshot.readings.map(reading => utcDayOf(reading.observedAt)))
      // 同一 UTC 日的旧点被这一轮替换；别的日子原样留着。
      const kept = state.points.filter(point => !(days.has(point.day) && snapshot.readings.some(reading => reading.index === point.index)))
      const added: DvolStorePoint[] = snapshot.readings.map(reading => ({
        index: reading.index,
        day: utcDayOf(reading.observedAt),
        observedAt: reading.observedAt,
        value: reading.value
      }))
      const today = [...days].sort().at(-1) ?? utcDayOf(snapshot.observedAt)
      await persist({
        schemaVersion: 1,
        points: trim([...kept, ...added], today),
        lastAttemptAt: snapshot.observedAt,
        lastSuccessAt: snapshot.observedAt,
        consecutiveFailures: 0
      })
    },
    async recordFailure(input) {
      await persist({
        ...state,
        lastAttemptAt: input.at,
        consecutiveFailures: state.consecutiveFailures + 1
      })
    },
    readState: () => state
  })
}
