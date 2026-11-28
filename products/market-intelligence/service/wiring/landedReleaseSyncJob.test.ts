import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { createMarketCalendarAnalysisDueTable } from '../intelligence/macro-calendar/marketCalendarAnalysisDueTable'
import { scanMarketCalendarReleaseAnalysis } from '../intelligence/macro-calendar/marketCalendarReleaseAnalysisScanJob'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from '../intelligence/macro-calendar/marketCalendarStandardTable'
import { createMacroCalendarRepository } from '../intelligence/macro-calendar/macroCalendarRepository'
import { createMacroCalendarSqlite } from '../intelligence/macro-calendar/macroCalendarSqlite'
import { landedReleaseScope } from '../intelligence/macro-calendar/marketCalendarHistoricalValueFill'
import type { MacroCalendarRevision } from '../intelligence/macro-calendar/macroCalendarContracts'
import { createLandedReleaseSyncJob, landedReleaseSyncJobPolicy } from './landedReleaseSyncJob'
import { scheduleLandedReleaseAlignment } from './calendarStandardRows'

/**
 * 发布落地后的一次性同步（架构师 2026-11-25）：**别靠重启**。
 *
 * 判据照用户那一单：BEA 今晚 13:31Z 把 10 月写进 revision 表、标准表还是启动时那批 9 月的值。
 * 跑一次之后 10 月四格有值、9 月年率从 3.64887 变 3.66925，且再跑一遍不再动任何一行。
 */

const landedAt = '2026-11-25T13:31:26.338Z'

function beaRevision(eventKey: string, actual: string, overrides: Partial<MacroCalendarRevision> = {}): MacroCalendarRevision {
  return {
    revisionId: `rev-${eventKey}`, eventKey, releaseGroupKey: 'US.BEA.PCE.2026-10',
    eventFamily: eventKey.startsWith('US.CORE') ? 'core-pce' : 'pce', eventNameKey: eventKey.startsWith('US.CORE') ? 'core-pce' : 'pce',
    countryCode: 'US', importance: 'high', periodKey: '2026-M10', lifecycleState: 'released',
    revisionKind: 'official-release', scheduledDate: '2026-11-25', scheduledAt: '2026-11-25T13:30:00.000Z',
    detectedAt: landedAt, recordedAt: landedAt, providerId: 'macro-calendar-bea',
    descriptorId: 'macro-calendar-bea-official-release', sourceUrl: 'https://www.bea.gov/news/2026/personal-income-and-outlays-october-2026',
    evidenceHash: `evidence-${eventKey}`, evidenceRefs: [], snapshotHash: `snapshot-${eventKey}`,
    parsedValues: undefined as never, parserVersion: 'fixture-v1', caveats: [],
    actual: { displayValue: actual, numericValue: Number(actual), unit: 'percent' },
    ...overrides
  } as MacroCalendarRevision
}

/** FRED 的序列读数：一场发布里每个码只读一次，回的是最近几期的「期次 → 值」。 */
const series: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'US.PCE.SA.YOY': { '2026-10': '3.84459', '2026-09': '3.66925' },
  'US.PCE.SA.MOM': { '2026-10': '0.31750', '2026-09': '0.49084' },
  'US.CORE_PCE.SA.YOY': { '2026-10': '3.26112', '2026-09': '3.12116' },
  'US.CORE_PCE.SA.MOM': { '2026-10': '0.29252', '2026-09': '0.31650' }
}

function setup(): Readonly<{
  storage: ReturnType<typeof createMacroCalendarSqlite>
  repository: ReturnType<typeof createMacroCalendarRepository>
  database: ReturnType<typeof createMacroCalendarSqlite>['database']
}> {
  const storage = createMacroCalendarSqlite(':memory:')
  const repository = createMacroCalendarRepository({ storage })
  ensureCalendarStandardTables(storage.database)
  // 启动时写进去的那批：9 月年率 3.64887（修订前），10 月就是那条还没值的月率行。
  upsertCalendarStandardRow(storage.database, {
    countryCode: 'USA', metricKey: 'US.PCE.SA.YOY', periodKey: '2026-09', scheduledDate: '2026-10-29',
    timePrecision: 'date', status: 'published', valuesJson: JSON.stringify({ actual: '3.64887' }),
    sourceProviderId: 'macro-calendar-bea', sourceEventId: 'US.PCE.2026-09', parserVersion: 'v1',
    observedAt: '2026-10-29T12:30:00.000Z', firstSeenAt: '2026-10-29T12:30:00.000Z'
  })
  repository.appendIfNew(beaRevision('US.PCE.2026-10', '3.8'))
  repository.appendIfNew(beaRevision('US.CORE_PCE.2026-10', '3.3'))
  return { storage, repository, database: storage.database }
}

const valueOf = (database: ReturnType<typeof createMacroCalendarSqlite>['database'], metricKey: string, periodKey: string) => {
  const row = database.prepare(`select status, values_json from mi_calendar_events
    where metric_key = ? and period_key = ?`).get(metricKey, periodKey) as { status: string; values_json: string } | undefined
  return row === undefined ? undefined : { status: row.status, values: JSON.parse(row.values_json) as Record<string, string> }
}

function job(repository: ReturnType<typeof createMacroCalendarRepository>, database: ReturnType<typeof createMacroCalendarSqlite>['database'], overrides: Readonly<{
  enabled?: boolean
  readSeries?: (metricKey: string) => Promise<ReadonlyMap<string, string>>
  /** 分析库：待跑表住那里。缺省用日历库只为老用例省一行，新断言必须传一条**不同**的连接。 */
  analysisDatabase?: ReturnType<typeof createMacroCalendarSqlite>['database']
}> = {}) {
  const enqueued: unknown[] = []
  const instance = createLandedReleaseSyncJob({
    jobRuntime: {
      registerHandler: vi.fn(),
      enqueueDefinition: async (definition: unknown) => { enqueued.push(definition); return { id: 'run-1' } as never }
    } as never,
    database: () => database,
    analysisDatabase: () => overrides.analysisDatabase ?? database,
    listEffectiveMonthAsOf: repository.listEffectiveMonthAsOf,
    readSeries: overrides.readSeries ?? (async (metricKey) => new Map(Object.entries(series[metricKey] ?? {}))),
    readEnabled: async () => overrides.enabled ?? true,
    now: () => new Date(landedAt)
  })
  return { instance, enqueued }
}

describe('landedReleaseScope', () => {
  it('reads the just-landed release group and expands it to the whole release family', () => {
    const { storage, database } = setup()
    try {
      const scope = landedReleaseScope(database, { providerId: 'macro-calendar-bea' })
      expect(scope?.period).toBe('2026-10')
      // 月率那两个码不在 BEA 的发布映射里，但**同属这一场发布**：不带出来，四格永远凑不齐。
      expect(scope?.metricKeys).toEqual(expect.arrayContaining([
        'US.PCE.SA.YOY', 'US.PCE.SA.MOM', 'US.CORE_PCE.SA.YOY', 'US.CORE_PCE.SA.MOM'
      ]))
    } finally { storage.close() }
  })

  it('answers nothing when another provider landed last', () => {
    const { storage, database } = setup()
    try {
      expect(landedReleaseScope(database, { providerId: 'macro-calendar-bls' })).toBeUndefined()
    } finally { storage.close() }
  })
})

/**
 * 启动时补上一场留下的修订（Chief 2026-11-25 批准）：只取刚落地那一族的码、每个码读一次、
 * 第一次读失败就停。判据就是用户那一格：9 月年率 3.64887 → 3.66925。
 */
describe('scheduleLandedReleaseAlignment', () => {
  it('refreshes the earlier periods of the just-landed family once, after the startup signal', async () => {
    const { storage, database } = setup()
    try {
      const asked: string[] = []
      await scheduleLandedReleaseAlignment({
        database, after: Promise.resolve(),
        readSeries: async (metricKey) => {
          asked.push(metricKey)
          return new Map(Object.entries(series[metricKey] ?? {}))
        },
        nowMs: () => Date.parse(landedAt),
        providerId: landedReleaseSyncJobPolicy.providerId
      })
      // 一族四个码，各读一次（不按期次问）。
      expect(new Set(asked).size).toBe(asked.length)
      expect(asked.length).toBeLessThanOrEqual(4)
      expect(valueOf(database, 'US.PCE.SA.YOY', '2026-09')?.values.actual).toBe('3.66925')
      const audits = database.prepare(`select value_before, value_after, decision from mi_calendar_value_revisions
        where metric_key = 'US.PCE.SA.YOY' and period_key = '2026-09'`).all() as Array<Record<string, string>>
      expect(audits).toEqual([{ value_before: '3.64887', value_after: '3.66925', decision: 'write' }])
    } finally { storage.close() }
  })

  it('stops after the first unreadable series instead of hammering the quota', async () => {
    const { storage, database } = setup()
    try {
      const asked: string[] = []
      await scheduleLandedReleaseAlignment({
        database, after: Promise.resolve(),
        readSeries: async (metricKey) => { asked.push(metricKey); throw new Error('429') },
        nowMs: () => Date.parse(landedAt),
        providerId: landedReleaseSyncJobPolicy.providerId
      })
      expect(asked).toHaveLength(1)
      // 一格都没动：读失败不是「值没变」，也不是「这一期没有值」。
      expect(valueOf(database, 'US.PCE.SA.YOY', '2026-09')?.values.actual).toBe('3.64887')
    } finally { storage.close() }
  })
})

describe('createLandedReleaseSyncJob', () => {
  it('syncs the landed month and reconciles the family in one run', async () => {
    const { storage, repository, database } = setup()
    try {
      const report = await job(repository, database).instance.runOnce()
      expect(report.state).toBe('synced')
      expect(report.period).toBe('2026-10')
      // 官方两格：值来自 BEA 那一页（3.8 / 3.3）。
      expect(valueOf(database, 'US.PCE.SA.YOY', '2026-10')?.values.actual).toBe('3.8')
      expect(valueOf(database, 'US.CORE_PCE.SA.YOY', '2026-10')?.values.actual).toBe('3.3')
      // 官方不发布的两格：FRED 补上（BEA 发布页只有两个年率）。
      expect(valueOf(database, 'US.PCE.SA.MOM', '2026-10')).toMatchObject({
        status: 'published', values: { actual: '0.31750' }
      })
      expect(valueOf(database, 'US.CORE_PCE.SA.MOM', '2026-10')?.values.actual).toBe('0.29252')
      // 同一场发布会修订前几期：9 月年率 3.64887 → 3.66925（用户那一单的红证）。
      expect(valueOf(database, 'US.PCE.SA.YOY', '2026-09')?.values.actual).toBe('3.66925')
      expect(report.reconciled?.refreshed).toBeGreaterThanOrEqual(1)
      expect(report.reconciled?.filled).toBeGreaterThanOrEqual(2)
      // 发布落地那一刻写待跑行：一级指标（核心 PCE）发布即触发，两行、相差 45 分钟。
      const due = database.prepare(
        'select release_key, phase, due_at from mi_market_calendar_analysis_due order by due_at').all() as
        Array<{ release_key: string; phase: string; due_at: string }>
      expect(due.map((entry) => entry.phase)).toEqual(['initial', 'review'])
      expect(due[0]!.due_at).toBe('2026-11-25T13:45:00.000Z')
      expect(due[1]!.due_at).toBe('2026-11-25T14:30:00.000Z')
    } finally { storage.close() }
  })

  /**
   * 写入口与扫描方必须是同一个库（Chief 2026-11-27 派的那条）。
   *
   * 原来写入口接日历库、扫描方接分析库：两边各建一张同名空表，写进去的行永远扫不到，
   * 而且谁都不报错。这条用**一条独立注入的分析库**跑完整条链：job 写进去 → 扫描方读出来 → 到点入队。
   */
  it('写入口写进分析库的待跑行，扫描方读得到并到点入队', async () => {
    const { storage, repository, database } = setup()
    const analysisDatabase = new DatabaseSync(':memory:')
    try {
      await job(repository, database, { analysisDatabase }).instance.runOnce()

      // 日历库里不该有这张表：有就说明还在往错的库写。
      const calendarTables = database.prepare(
        "select count(*) n from sqlite_master where type = 'table' and name = 'mi_market_calendar_analysis_due'"
      ).get() as { n: number }
      expect(calendarTables.n).toBe(0)

      // 扫描方拿同一个句柄读：两行都在（+15 首份、+60 复盘）。
      const table = createMarketCalendarAnalysisDueTable(analysisDatabase)
      expect(table.listOpen().map((row) => row.phase)).toEqual(['initial', 'review'])

      // 到点（首份 13:45Z 之后）扫描：首份入队，复盘还在等首份。
      const enqueue = vi.fn(async (_input: { releaseKey: string; phase: string }) => 'queued' as const)
      const summary = await scanMarketCalendarReleaseAnalysis({
        table, enqueue, now: () => '2026-11-25T13:46:00.000Z'
      })
      expect(summary.enqueued).toBe(1)
      expect(enqueue.mock.calls[0]![0].phase).toBe('initial')
      expect(enqueue.mock.calls[0]![0].releaseKey).toContain('US.CORE_PCE')
      expect(table.read(enqueue.mock.calls[0]![0].releaseKey, 'initial')?.status).toBe('queued')
    } finally {
      analysisDatabase.close()
      storage.close()
    }
  })

  it('is idempotent: the second run changes no stored value', async () => {
    const { storage, repository, database } = setup()
    try {
      const instance = job(repository, database).instance
      await instance.runOnce()
      const snapshot = () => database.prepare(`select metric_key, period_key, values_json, status
        from mi_calendar_events order by metric_key, period_key`).all()
      const first = snapshot()
      const second = await instance.runOnce()
      expect(second.state).toBe('synced')
      // 补值与回刷都是 0：第二次没有任何一格需要动。
      expect(second.reconciled?.filled).toBe(0)
      expect(second.reconciled?.refreshed).toBe(0)
      expect(snapshot()).toEqual(first)
    } finally { storage.close() }
  })

  it('spends no request at all when the reader switched the feed off', async () => {
    const { storage, repository, database } = setup()
    try {
      const readSeries = vi.fn(async () => new Map())
      const report = await job(repository, database, { enabled: false, readSeries }).instance.runOnce()
      expect(report).toEqual({ state: 'skipped', reason: 'disabled' })
      expect(readSeries).not.toHaveBeenCalled()
      expect(valueOf(database, 'US.PCE.SA.YOY', '2026-10')).toBeUndefined()
    } finally { storage.close() }
  })

  /**
   * 一次性定义：`trigger` 是 `manual`、**没有 `audience`**（那一段只属于进调度表的定义）。
   * 它也不登记调度：这里根本没有 `setSchedule` 这个依赖，读了关闭开关也不会留下一个定义。
   */
  it('enqueues one manual definition and never a schedule', async () => {
    const { storage, repository, database } = setup()
    try {
      const { instance, enqueued } = job(repository, database)
      await instance.enqueueNow()
      expect(enqueued).toHaveLength(1)
      const definition = enqueued[0] as Record<string, unknown>
      expect(definition).toMatchObject({
        id: landedReleaseSyncJobPolicy.definitionId,
        handlerId: landedReleaseSyncJobPolicy.handlerId,
        owner: 'product',
        productId: 'market-intelligence',
        trigger: { kind: 'manual' }
      })
      expect('audience' in definition).toBe(false)
    } finally { storage.close() }
  })
})
