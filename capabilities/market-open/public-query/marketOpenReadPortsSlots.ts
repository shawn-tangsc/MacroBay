/**
 * 酉鸡读口：今日 08:00 槽位状态（从 marketOpenReadPorts 抽出，行为不变）。
 */
import { marketOpenRecordIdOf } from '../contracts/verdictRecord'
import { dailyOpenInstantFor, dailyOpenInstantOfLocalDay } from '../jobs/dailyOpenSlot'
import { slotDedupeDay } from '../jobs/sessionSlotCoverage'
import { marketOpenSchedulePolicy } from '../jobs/sessionSlotSchedule'
import { MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY } from '../contracts/triggerKeys'
import { horizon24hOf, type MarketOpenSlotStatus } from './marketOpenReadPortsModel'
import {
  readPortNow, readPortRuns, readPortStore, readPortTimeZone,
  UNREADABLE_MISSING_STORE, UNREADABLE_STORE_READ
} from './marketOpenReadPortsState'
import { wallClockAt } from '@platform/time/timeZoneClock'
import { slotDedupeDayOfInstant } from './marketOpenReadPortsModel'

export async function queryMarketOpenSlotStatus(input: Readonly<{ from: string; to: string }>): Promise<
    | { state: 'available'; slots: readonly MarketOpenSlotStatus[] }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const fromMs = Date.parse(input.from)
    const toMs = Date.parse(input.to)
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { state: 'unreadable', reasonCode: 'invalid-window' }
    const timeZone = readPortTimeZone()
    const nowIso = readPortNow()
    const nowMs = Date.parse(nowIso)
    let runs: readonly import('./marketOpenReadPortsState').MarketOpenSlotRun[]
    try {
      runs = readPortRuns()
    } catch {
      return { state: 'unreadable', reasonCode: 'analysis-runs-unreadable' }
    }
    const dailyRuns = runs.filter((run) => run.triggerKey === MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY)
    const localDays = new Map<string, { year: number; month: number; day: number }>()
    for (let ms = fromMs - 2 * 86_400_000; ms <= toMs + 2 * 86_400_000; ms += 86_400_000) {
      const wall = wallClockAt(ms, timeZone)
      if (wall === null) continue
      const key = `${wall.year}-${String(wall.month).padStart(2, '0')}-${String(wall.day).padStart(2, '0')}`
      if (!localDays.has(key)) localDays.set(key, { year: wall.year, month: wall.month, day: wall.day })
    }
    const slots: MarketOpenSlotStatus[] = []
    for (const day of localDays.values()) {
      const instant = dailyOpenInstantOfLocalDay(day, timeZone)
      if (instant === null) continue
      if (instant.atMs < fromMs || instant.atMs > toMs) continue
      const recordId = marketOpenRecordIdOf(slotDedupeDayOfInstant(instant.at))
      const recordOutcome = store.versionsOfOutcome(recordId)
      if (recordOutcome.state === 'unreadable') return UNREADABLE_STORE_READ
      if (recordOutcome.versions.length > 0) {
        const latest = recordOutcome.versions[recordOutcome.versions.length - 1]!
        slots.push({ scheduledFor: instant.at, state: 'published', recordId, latestVersion: latest.version })
        continue
      }
      const windowRuns = dailyRuns.filter((run) => {
        const ms = Date.parse(run.queuedAt)
        return Number.isFinite(ms) && ms >= instant.atMs && ms < instant.atMs + marketOpenSchedulePolicy.dailyCutoffAfterMs
      })
      const inFlight = windowRuns.some((run) => run.status === 'queued' || run.status === 'running')
      const attempts = windowRuns.length
      const cutoffAt = instant.atMs + marketOpenSchedulePolicy.dailyCutoffAfterMs
      if (inFlight) {
        slots.push({ scheduledFor: instant.at, state: 'running' })
        continue
      }
      if (nowMs >= cutoffAt) {
        if (attempts === 0) {
          slots.push({ scheduledFor: instant.at, state: 'missed' })
        } else {
          const last = windowRuns[windowRuns.length - 1]!
          slots.push({
            scheduledFor: instant.at, state: 'failed',
            failureCode: last.failureCode ?? last.failureDetailCode ?? 'analysis-failed'
          })
        }
        continue
      }
      if (attempts >= marketOpenSchedulePolicy.dailyAttemptOffsetsMs.length) {
        const last = windowRuns[windowRuns.length - 1]!
        slots.push({
          scheduledFor: instant.at, state: 'failed',
          failureCode: last.failureCode ?? last.failureDetailCode ?? 'analysis-failed'
        })
        continue
      }
      if (attempts > 0) {
        const nextOffset = marketOpenSchedulePolicy.dailyAttemptOffsetsMs[attempts] ?? 0
        slots.push({
          scheduledFor: instant.at, state: 'retrying',
          retry: { attempt: attempts, nextAt: new Date(instant.atMs + nextOffset).toISOString() }
        })
        continue
      }
      // 尚未有第一次运行行：到点后是「进行中/等待首跑」，不显示「正在自动再试（第 0 次）」。
      slots.push({ scheduledFor: instant.at, state: nowMs < instant.atMs ? 'not-due' : 'running' })
    }
    slots.sort((left, right) => Date.parse(left.scheduledFor) - Date.parse(right.scheduledFor))
    return { state: 'available', slots }
 }

/**
 * 手动重新判断的当前运行态：只认酉鸡自己的手动运行行（`manual.refresh` / `manual.initial`，不带模块），
 * 按触发时刻所在读者本地日映射到 `zodiac-rooster:open08:<UTC 日>`；最新一条决定 running / failed / none。
 * 读不到运行行（分析仓尚未登记/抛错）返回 `unreadable`，不当成「没有在跑」。
 */
export async function queryMarketOpenManualRefreshStatus(input: Readonly<{ recordId: string }>): Promise<
    | { state: 'available'; status: 'running' | 'failed' | 'none'; failureCode?: string }
    | { state: 'unreadable'; reasonCode: string }
  > {
    const store = readPortStore()
    if (store === undefined) return UNREADABLE_MISSING_STORE
    const timeZone = readPortTimeZone()
    let runs: readonly import('./marketOpenReadPortsState').MarketOpenSlotRun[]
    try {
      runs = readPortRuns()
    } catch {
      return { state: 'unreadable', reasonCode: 'analysis-runs-unreadable' }
    }
    const matching = runs
      .filter((run) => (run.triggerKey === 'manual.refresh' || run.triggerKey === 'manual.initial')
        && (run.moduleId === undefined || run.moduleId === null || run.moduleId === ''))
      .filter((run) => {
        const slot = dailyOpenInstantFor(run.queuedAt, timeZone)
        return slot !== null && marketOpenRecordIdOf(slotDedupeDay(slot.at)) === input.recordId
      })
      .sort((left, right) => Date.parse(left.queuedAt) - Date.parse(right.queuedAt))
    const latest = matching[matching.length - 1]
    if (latest === undefined) return { state: 'available', status: 'none' }
    if (latest.status === 'queued' || latest.status === 'running') return { state: 'available', status: 'running' }
    if (latest.status === 'succeeded') return { state: 'available', status: 'none' }
    return {
      state: 'available',
      status: 'failed',
      failureCode: latest.failureCode ?? latest.failureDetailCode
        ?? (latest.status === 'failed' ? 'analysis-failed' : latest.status)
    }
 }
