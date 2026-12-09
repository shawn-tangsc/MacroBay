import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createJobRunSqliteRepository } from './jobRunSqliteRepository'
import { jobRunRetentionPolicy, runJobRunRetention, scheduleJobRunRetention, sweepJobRunRetention } from './jobRunRetention'
import type { JobRunRecord } from '../contracts/jobTypes'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function repository() {
  const directory = mkdtempSync(join(tmpdir(), 'job-retention-'))
  created.push(directory)
  const store = createJobRunSqliteRepository(join(directory, 'jobs.sqlite'))
  let sequence = 0
  const append = (definitionId: string, status: JobRunRecord['status'], createdAt: string): void => {
    sequence += 1
    store.upsertRun({
      id: `run-${sequence}`, definitionId, handlerId: `${definitionId}.handler`, owner: 'platform',
      title: definitionId, status, trigger: { kind: 'interval' }, payload: {}, attempt: 1, maxAttempts: 1,
      createdAt, startedAt: createdAt, completedAt: createdAt, logs: [{ at: createdAt, level: 'info', message: 'done' }]
    } as JobRunRecord)
  }
  return { store, append }
}

const now = '2026-10-08T00:00:00.000Z'
const withinWindow = '2026-09-20T00:00:00.000Z'
const outsideWindow = '2026-08-01T00:00:00.000Z'

describe('job run retention', () => {
  it('keeps runs inside the detail window and aggregates only the ones it removes', () => {
    const { store, append } = repository()
    append('collect.a', 'completed', withinWindow)
    append('collect.a', 'completed', outsideWindow)
    append('collect.a', 'failed', outsideWindow)
    append('collect.b', 'completed', outsideWindow)

    const result = runJobRunRetention({ store, now: () => now })

    expect(result.deletedRuns).toBe(3)
    expect(store.listRunPage({}).runs.map(run => run.id)).toEqual(['run-1'])
    expect(store.listRunAggregates()).toEqual([
      { day: '2026-08-01', definitionId: 'collect.a', runs: 2, failures: 1 },
      { day: '2026-08-01', definitionId: 'collect.b', runs: 1, failures: 0 }
    ])
    store.close()
  })

  it('is idempotent, so a repeated sweep cannot double count', () => {
    const { store, append } = repository()
    append('collect.a', 'completed', outsideWindow)
    append('collect.a', 'failed', outsideWindow)

    expect(runJobRunRetention({ store, now: () => now }).deletedRuns).toBe(2)
    expect(runJobRunRetention({ store, now: () => now }).deletedRuns).toBe(0)
    expect(store.listRunAggregates()).toEqual([{ day: '2026-08-01', definitionId: 'collect.a', runs: 2, failures: 1 }])
    store.close()
  })

  it('stops at the batch limit and reports that more work remains', () => {
    const { store, append } = repository()
    for (let index = 0; index < 5; index += 1) append('collect.a', 'completed', outsideWindow)

    const first = runJobRunRetention({ store, now: () => now, batchLimit: 2 })

    expect(first.deletedRuns).toBe(2)
    expect(first.hasMore).toBe(true)
    expect(store.listRunAggregates()).toEqual([{ day: '2026-08-01', definitionId: 'collect.a', runs: 2, failures: 0 }])
    expect(runJobRunRetention({ store, now: () => now, batchLimit: 2 }).deletedRuns).toBe(2)
    expect(runJobRunRetention({ store, now: () => now, batchLimit: 2 }).deletedRuns).toBe(1)
    expect(store.listRunPage({}).runs).toEqual([])
    expect(store.listRunAggregates()).toEqual([{ day: '2026-08-01', definitionId: 'collect.a', runs: 5, failures: 0 }])
    store.close()
  })

  it('sweeps once immediately and then on its interval, and survives a failing sweep', () => {
    const timers: { callback: () => void; cleared: boolean }[] = []
    let calls = 0
    const store = {
      purgeRunsOlderThan: () => {
        calls += 1
        if (calls === 2) throw new Error('transient')
        return { deletedRuns: 0, hasMore: false }
      },
      countRunsOlderThan: () => 0
    }
    const dispose = scheduleJobRunRetention(store, {
      setInterval: (callback) => { timers.push({ callback, cleared: false }); return 1 as unknown as ReturnType<typeof setInterval> },
      clearInterval: () => { for (const timer of timers) timer.cleared = true }
    })
    expect(calls).toBe(1)
    expect(() => timers[0]!.callback()).not.toThrow()
    expect(calls).toBe(2)
    dispose()
    expect(timers[0]!.cleared).toBe(true)
  })

  it('names the policy values the sweep depends on', () => {
    expect(jobRunRetentionPolicy.detailRetentionDays).toBe(30)
    expect(jobRunRetentionPolicy.batchLimit).toBeGreaterThan(0)
    expect(jobRunRetentionPolicy.sweepIntervalMs).toBeGreaterThan(0)
  })

  /**
   * 清理语句取最老一批时必须走索引。
   *
   * 判据不是「索引存在」，而是**那条真实语句的查询计划**：没有 `created_at` 索引时
   * SQLite 只会给 `SCAN job_runs` + `USE TEMP B-TREE FOR ORDER BY`——27 万行实测 47ms
   * （冷缓存 327ms），而 `detailRetentionDays` 是 30 天、行数每天涨一万，这条扫描只会更慢。
   * 把 `idx_job_runs_created_at` 从 schema 里删掉，这条用例当场红。
   */
  it('sweeps by created_at through the index instead of scanning the ledger', () => {
    const directory = mkdtempSync(join(tmpdir(), 'job-retention-plan-'))
    created.push(directory)
    const path = join(directory, 'jobs.sqlite')
    const store = createJobRunSqliteRepository(path)
    store.upsertRun({
      id: 'run-plan-1', definitionId: 'collect.a', handlerId: 'collect.a.handler', owner: 'platform',
      title: 'collect.a', status: 'completed', trigger: { kind: 'interval' }, payload: {}, attempt: 1,
      maxAttempts: 1, createdAt: outsideWindow, startedAt: outsideWindow, completedAt: outsideWindow,
      logs: [{ at: outsideWindow, level: 'info', message: 'done' }]
    } as JobRunRecord)
    store.close()

    const db = new DatabaseSync(path)
    // 与 `purgeRunsOlderThan` 逐字同形，这样挪动那句 SQL 也会被这条用例看见。
    const plan = db
      .prepare(
        'explain query plan select id, definition_id, status, created_at from job_runs where created_at < ? order by created_at asc, id asc limit ?'
      )
      .all(now, 500) as { detail: string }[]
    db.close()

    const details = plan.map((row) => row.detail).join('\n')
    expect(details).toContain('idx_job_runs_created_at')
    expect(details).not.toContain('SCAN job_runs')
    expect(details).not.toContain('TEMP B-TREE')
  })
})

/**
 * 一次启动内的清理必须把积压清到预算，而不是只删一批 500 就收手。
 *
 * 这一组用例盯的是「删了多少 / 还剩多少 / 让出了几次」三个事实，而不是执行了几条语句：
 * 过去 `hasMore` 没有任何消费者，一次启动只删一批，而写入侧每天 1.2 万行——保留期
 * 实际上只能靠反复重启维持，进程长跑就一天涨 1.15 万行。
 */
describe('job run retention within one startup budget', () => {
  /**
   * 真库种子：先用仓储建表，再一次性批量插入 N 行（单事务，避免 fsync 拖慢用例）。
   * 行都早于 30 天截止线，所以它们全部是「这次启动该删的」。
   */
  function seededLedger(count: number): { store: ReturnType<typeof createJobRunSqliteRepository> } {
    const directory = mkdtempSync(join(tmpdir(), 'job-retention-budget-'))
    created.push(directory)
    const path = join(directory, 'jobs.sqlite')
    createJobRunSqliteRepository(path).close()

    const db = new DatabaseSync(path)
    const insert = db.prepare(
      `insert into job_runs (id, definition_id, handler_id, owner, product_id, title, status,
        trigger_json, payload_json, concurrency_key, attempt, max_attempts, created_at, started_at,
        completed_at, last_error, progress_json, result_json, logs_json)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    db.exec('begin immediate')
    for (let index = 0; index < count; index += 1) {
      insert.run(
        `run-budget-${index}`, 'collect.a', 'collect.a.handler', 'platform', null, 'collect.a',
        index % 10 === 0 ? 'failed' : 'completed', '{}', '{}', null, 1, 1,
        outsideWindow, outsideWindow, outsideWindow, null, null, null, '[]'
      )
    }
    db.exec('commit')
    db.close()
    return { store: createJobRunSqliteRepository(path) }
  }

  it('clears 10,000 of a 12,000-row backlog, yields each round, and reports the rest', async () => {
    const { store } = seededLedger(12_000)
    let yields = 0
    const logged: Array<{ deleted: number; rounds: number; remaining?: number }> = []

    const result = await sweepJobRunRetention({
      store,
      now: () => now,
      yieldBetweenRounds: async () => { yields += 1 },
      log: (_level, _event, fields) => { logged.push(fields) }
    })

    expect(result.deletedRuns).toBe(10_000)
    expect(result.rounds).toBe(20)
    expect(result.remaining).toBe(2_000)
    // 每批之间都让出一次；最后一批之后没有下一批，所以是 19 次而不是 20 次。
    expect(yields).toBe(19)
    expect(logged).toEqual([{ deleted: 10_000, rounds: 20, remaining: 2_000 }])
    store.close()
  })

  it('loses nothing at the budget: the next startup finishes it and the daily counters add up', async () => {
    const { store } = seededLedger(12_000)
    const first = await sweepJobRunRetention({ store, now: () => now, yieldBetweenRounds: async () => {} })
    const second = await sweepJobRunRetention({ store, now: () => now, yieldBetweenRounds: async () => {} })

    // ④ 删掉的 + 剩的 = 启动时该删的总数，且第二次把剩下的删完。
    expect(first.deletedRuns + (first.remaining ?? 0)).toBe(12_000)
    expect(second.deletedRuns).toBe(2_000)
    // 2000 行正好 4 整批，所以第 5 轮是一次空批：只有删到 0 才能证明没有剩余
    // （「这批正好 500」和「只剩 500」是同一个返回形状，不确认就会漏掉尾巴）。
    expect(second.rounds).toBe(5)
    expect('remaining' in second).toBe(false)
    // 详情删光了，但每天的成功/失败计数一条不少——「删干净」不等于「把账也删了」。
    const aggregates = store.listRunAggregates()
    expect(aggregates.reduce((sum, row) => sum + row.runs, 0)).toBe(12_000)
    expect(aggregates.reduce((sum, row) => sum + row.failures, 0)).toBe(1_200)
    expect(store.listRunPage({}).runs).toEqual([])
    store.close()
  })

  it('finishes a small backlog in one round and reports no remainder', async () => {
    const { store } = seededLedger(300)
    const logged: Array<{ deleted: number; rounds: number; remaining?: number }> = []

    const result = await sweepJobRunRetention({
      store,
      now: () => now,
      log: (_level, _event, fields) => { logged.push(fields) }
    })

    expect(result.deletedRuns).toBe(300)
    expect(result.rounds).toBe(1)
    expect('remaining' in result).toBe(false)
    expect(logged).toEqual([{ deleted: 300, rounds: 1 }])
    store.close()
  })
})
