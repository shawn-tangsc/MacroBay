import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler } from '@platform/jobs'

import { createSquareHotTopicsJob, SQUARE_HOT_TOPICS_JOB_SUFFIX } from './squareHotTopicsJob'
import { createSquareHotTopicsToolHandler, SQUARE_HOT_TOPICS_NOT_CAPTURED } from './squareHotTopicsTool'

/**
 * 调度与只读工具（Chief 2026-12-06 的验收两条）：
 * 停用后注册表里不留定义；工具在「库里没有」时给码，不给空数组。
 */
/** 桩按**真实**的 deps 类型写：上一版用 `as never` 把形状关掉，正是这次事故的同一种写法。 */
/** 旧值逐字保留：id 由注册方拼 `productId.后缀`，拼出来必须与 2026-12-06 定的一致。 */
const PRODUCT_ID = 'market-intelligence'
const SQUARE_HOT_TOPICS_JOB_ID = `${PRODUCT_ID}.${SQUARE_HOT_TOPICS_JOB_SUFFIX}`

type JobRuntimeStub = Parameters<typeof createSquareHotTopicsJob>[0]['jobRuntime']
type ScheduleInput = Parameters<JobRuntimeStub['setSchedule']>[0]

/** 作业上下文按真实类型造：只桩掉日志，其余按平台给的最小形状。 */
function jobContext(logged: string[]): JobContext {
  return {
    jobRunId: 'job-run-1',
    signal: new AbortController().signal,
    progress: async () => undefined,
    log: async (entry) => { logged.push(entry.message) }
  }
}

function jobRuntimeWithLogs() {
  const logs: Array<{ state?: string; reason?: string }> = []
  const base = jobRuntime()
  return { ...base, logs, runtime: base.runtime }
}

function jobRuntime() {
  const schedules = new Map<string, unknown>()
  const handlers = new Map<string, JobHandler>()
  return {
    schedules,
    handlers,
    runtime: {
      setSchedule: (definition: ScheduleInput) => { schedules.set(definition.id, definition) },
      removeSchedule: (id: string) => { schedules.delete(id) },
      registerHandler: (id: string, handler: JobHandler) => { handlers.set(id, handler) }
    }
  }
}

describe('squareHotTopicsJob', () => {
  it('declares an audience the platform accepts (regression: "system" threw and was swallowed)', async () => {
    // 2026-12-06 事故：audience 写成 'system'，assertAudience 抛错，被 `.catch(() => undefined)` 吞掉，
    // 结果「任务一次都没跑过」而日志里一个字都没有。这里钉两条：值合法、失败会写日志。
    const { runtime, schedules, logs } = jobRuntimeWithLogs()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => ({ state: 'failed', reason: 'parse-empty' }),
      isEnabled: async () => true,
      log: (entry) => { logs.push(entry.fields as { state?: string; reason?: string }) }
    })
    await job.sync()
    expect(schedules.get(SQUARE_HOT_TOPICS_JOB_ID)).toMatchObject({ audience: 'user' })
    expect(logs.some((entry) => entry.state === 'registered')).toBe(true)
  })

  it('logs skipped instead of staying silent when the source is off at startup', async () => {
    const { runtime, schedules, logs } = jobRuntimeWithLogs()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => ({ state: 'failed', reason: 'parse-empty' }),
      isEnabled: async () => false,
      log: (entry) => { logs.push(entry.fields as { state?: string; reason?: string }) }
    })
    await job.sync()
    expect(schedules.size).toBe(0)
    expect(logs.some((entry) => entry.state === 'removed' && entry.reason === 'source-disabled')).toBe(true)
  })

  it('runs the post-capture processing once when a round is captured, and not on failure', async () => {
    const { runtime } = jobRuntime()
    const process = vi.fn(async () => {})
    const captured = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => ({ state: 'captured', itemCount: 10, capturedAt: '2026-12-09T00:00:00.000Z' }),
      process,
      isEnabled: async () => true,
      catchUpDue: () => true
    })
    await captured.catchUp()
    expect(process).toHaveBeenCalledTimes(1)

    const failed = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => ({ state: 'failed', reason: 'parse-empty' }),
      process,
      isEnabled: async () => true,
      catchUpDue: () => true
    })
    await failed.catchUp()
    expect(process).toHaveBeenCalledTimes(1)
  })

  it('logs a failed catch-up with its code, instead of dropping the result on the floor', async () => {
    // 2026-12-06 第二次事故：`return deps.collect()` 把 {state:'failed', reason} 丢掉，日志零行。
    const { runtime, logs } = jobRuntimeWithLogs()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => ({ state: 'failed', reason: 'waf-blocked' }),
      isEnabled: async () => true,
      catchUpDue: () => true,
      log: (entry) => { logs.push(entry.fields as { state?: string; reason?: string }) }
    })
    await job.catchUp()
    expect(logs.some((entry) => entry.state === 'failed' && entry.reason === 'waf-blocked')).toBe(true)
  })

  it('logs a thrown catch-up by name and does not take the startup chain down', async () => {
    const { runtime, logs } = jobRuntimeWithLogs()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => { throw new TypeError('boom') },
      isEnabled: async () => true,
      catchUpDue: () => true,
      log: (entry) => { logs.push(entry.fields as { state?: string; reason?: string }) }
    })
    await expect(job.catchUp()).resolves.toBeUndefined()
    expect(logs.some((entry) => entry.state === 'failed' && entry.reason === 'threw:TypeError')).toBe(true)
  })

  it('catches up once right after registering, so the first data does not wait a full cycle', async () => {
    const { runtime } = jobRuntimeWithLogs()
    const collect = vi.fn(async () => ({ state: 'captured' as const, itemCount: 10, capturedAt: '2026-12-06T15:00:00.000Z' }))
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID, jobRuntime: runtime, collect, isEnabled: async () => true, catchUpDue: () => true })
    await job.catchUp()
    expect(collect).toHaveBeenCalledTimes(1)
    // 已有新鲜数据时不重复抓。
    const fresh = createSquareHotTopicsJob({
      productId: PRODUCT_ID, jobRuntime: runtime, collect, isEnabled: async () => true, catchUpDue: () => false })
    await fresh.catchUp()
    expect(collect).toHaveBeenCalledTimes(1)
    // 源关着时连补抓都不发生（不会建窗）。
    const off = createSquareHotTopicsJob({
      productId: PRODUCT_ID, jobRuntime: runtime, collect, isEnabled: async () => false, catchUpDue: () => true })
    await off.catchUp()
    expect(collect).toHaveBeenCalledTimes(1)
  })

  it('registers a 30-minute interval when enabled, and leaves nothing behind when disabled', async () => {
    let enabled = true
    const { runtime, schedules } = jobRuntime()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID, jobRuntime: runtime, collect: async () => ({ state: 'failed', reason: 'parse-empty' }), isEnabled: async () => enabled })

    await job.sync()
    expect(schedules.size).toBe(1)
    expect(schedules.get(SQUARE_HOT_TOPICS_JOB_ID)).toMatchObject({
      id: SQUARE_HOT_TOPICS_JOB_ID,
      trigger: { kind: 'interval', intervalMs: 30 * 60 * 1_000 }
    })

    enabled = false
    await job.sync()
    // 全禁用之后 `listSchedules()` 里不许留本产品的定义。
    expect(schedules.size).toBe(0)
  })

  it('re-checks the switch inside the handler, so a switch-off cannot still open a window', async () => {
    const collect = vi.fn(async () => ({ state: 'captured' as const, itemCount: 3, capturedAt: '2026-12-06T06:00:00.000Z' }))
    const { runtime, handlers } = jobRuntime()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID, jobRuntime: runtime, collect, isEnabled: async () => false })
    job.start()
    const handler = handlers.get(SQUARE_HOT_TOPICS_JOB_ID)!
    await handler({}, jobContext([]))
    expect(collect).not.toHaveBeenCalled()
  })

  it('logs the reason code when a round fails, so "why is it not updating" has an answer', async () => {
    const logged: string[] = []
    const { runtime, handlers } = jobRuntime()
    const job = createSquareHotTopicsJob({
      productId: PRODUCT_ID,
      jobRuntime: runtime,
      collect: async () => ({ state: 'failed', reason: 'waf-blocked' }),
      isEnabled: async () => true
    })
    job.start()
    await handlers.get(SQUARE_HOT_TOPICS_JOB_ID)!({}, jobContext(logged))
    expect(logged.join('\n')).toContain('waf-blocked')
  })
})

describe('get_square_hot_topics（只读，只读已落库那一版）', () => {
  it('answers with the captured time and the stale flag, never a bare list', async () => {
    const handle = createSquareHotTopicsToolHandler({
      now: () => '2026-12-06T06:10:00.000Z',
      readLatest: () => ({
        capture: {
          capturedAt: '2026-12-06T06:00:00.000Z',
          sourcePage: 'https://www.binance.com/en/square/trends',
          items: [{ rank: 1, topicTag: '#BTCBottom', topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom' }]
        },
        stale: false
      })
    })
    await expect(handle()).resolves.toEqual({
      capturedAt: '2026-12-06T06:00:00.000Z',
      stale: false,
      rows: [{ rank: 1, topicTag: '#BTCBottom', topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom' }]
    })
  })

  it('throws a named code when nothing was ever captured, instead of returning an empty list', async () => {
    const handle = createSquareHotTopicsToolHandler({ now: () => '2026-12-06T06:10:00.000Z', readLatest: () => undefined })
    await expect(handle()).rejects.toMatchObject({ code: SQUARE_HOT_TOPICS_NOT_CAPTURED })
  })
})
