import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  createMacroCalendarSqlite,
  migrateMacroCalendarSchema,
  readOptionsExpiryMonthSchedule
} from '@capabilities/event-watch'

import { buildOptionSkewChainFixture } from '../option-skew/optionSkewChainFixture'
import { wireOptionSkew } from './optionSkewWiring'

const PRODUCT_ID = 'demo-product'
const JOB_ID = 'demo.collect-option-skew'

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'option-skew-wiring-'))
}

function jobRuntimeStub() {
  return {
    registerHandler: vi.fn(),
    setSchedule: vi.fn(),
    removeSchedule: vi.fn(),
    enqueueManual: vi.fn(async () => undefined)
  }
}

function pointOf(day: string) {
  return {
    day, observedAt: `${day}T05:00:00.000Z`, riskReversal: 6.7, putIv25: 62.7, callIv25: 56,
    tenorDays: 30, expiries: ['2026-12-11T08:00:00.000Z', '2026-12-25T08:00:00.000Z'], underlyingPrice: 90_000
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

const unusedFetch = (() => { throw new Error('the wiring test must not go to the network') }) as never

describe('option skew wiring: startup catch-up', () => {
  it('runs one round at startup when the source is on and today has no point', async () => {
    const dataDir = await tempDir()
    const jobRuntime = jobRuntimeStub()
    const wiring = wireOptionSkew({
      productId: PRODUCT_ID,
      jobId: JOB_ID,
      jobRuntime: jobRuntime as never,
      platformFetch: unusedFetch,
      dataDir,
      isEnabled: async () => true,
      onReady: () => undefined
    })

    // 补跑走的是作业队列（有一条运行记录），不是悄悄跑一下。
    await wiring.ready
    // 启动补跑是自动路径：要进启动静默窗，所以第二个参数必须带上 defer
    expect(jobRuntime.enqueueManual).toHaveBeenCalledWith(
      JOB_ID,
      { deferDuringStartupQuiet: true }
    )
  })

  it('stays quiet when today already has a point', async () => {
    const dataDir = await tempDir()
    await writeFile(join(dataDir, 'option-skew-points.json'), JSON.stringify({
      schemaVersion: 1, points: [pointOf(today())], consecutiveFailures: 0
    }), 'utf8')
    const jobRuntime = jobRuntimeStub()
    const wiring = wireOptionSkew({
      productId: PRODUCT_ID,
      jobId: JOB_ID,
      jobRuntime: jobRuntime as never,
      platformFetch: unusedFetch,
      dataDir,
      isEnabled: async () => true,
      onReady: () => undefined
    })

    await wiring.ready
    expect(jobRuntime.registerHandler).toHaveBeenCalled()
    expect(jobRuntime.enqueueManual).not.toHaveBeenCalled()
  })

  it('does not run when the reader has the source switched off', async () => {
    const dataDir = await tempDir()
    const jobRuntime = jobRuntimeStub()
    const wiring = wireOptionSkew({
      productId: PRODUCT_ID,
      jobId: JOB_ID,
      jobRuntime: jobRuntime as never,
      platformFetch: unusedFetch,
      dataDir,
      isEnabled: async () => false,
      onReady: () => undefined
    })

    await wiring.ready
    expect(jobRuntime.registerHandler).toHaveBeenCalled()
    expect(jobRuntime.enqueueManual).not.toHaveBeenCalled()
  })

  it('does not run on top of a store it cannot read', async () => {
    const dataDir = await tempDir()
    await writeFile(join(dataDir, 'option-skew-points.json'), '{ corrupt', 'utf8')
    const jobRuntime = jobRuntimeStub()
    const wiring = wireOptionSkew({
      productId: PRODUCT_ID,
      jobId: JOB_ID,
      jobRuntime: jobRuntime as never,
      platformFetch: unusedFetch,
      dataDir,
      isEnabled: async () => true,
      onReady: () => undefined
    })

    await wiring.ready
    expect(jobRuntime.registerHandler).toHaveBeenCalled()
    expect(jobRuntime.enqueueManual).not.toHaveBeenCalled()
  })

})

function deribitChainFetch(nowMs: number): (url: string, init?: RequestInit) => Promise<Response> {
  const fixture = buildOptionSkewChainFixture({ nowMs })
  const instruments = fixture.instruments.map((instrument) => ({
    instrument_name: instrument.instrumentName,
    expiration_timestamp: instrument.expiryMs,
    strike: instrument.strike,
    option_type: instrument.optionType,
    contract_size: 1,
    settlement_period: 'month'
  }))
  const summaries = fixture.quotes.map((quote) => ({
    instrument_name: quote.instrumentName,
    mark_iv: quote.markIv,
    bid_price: quote.bidPrice,
    ask_price: quote.askPrice,
    open_interest: quote.openInterest,
    underlying_price: quote.underlyingPrice
  }))
  return async (url: string) => {
    if (url.includes('currency=ETH')) return new Response('{}', { status: 503 })
    if (url.includes('get_instruments')) {
      return new Response(JSON.stringify({ result: instruments }), { status: 200 })
    }
    if (url.includes('get_book_summary_by_currency')) {
      return new Response(JSON.stringify({ result: summaries }), { status: 200 })
    }
    if (url.includes('get_index_price')) {
      return new Response(JSON.stringify({ result: { index_price: 90_000 } }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }
}

function handlerOf(jobRuntime: ReturnType<typeof jobRuntimeStub>) {
  const call = jobRuntime.registerHandler.mock.calls[0] as unknown[] | undefined
  return call?.[1] as ((payload: unknown, context: unknown) => Promise<void>) | undefined
}

function handlerContext(logs: string[], results: Array<Record<string, unknown>>) {
  return {
    jobRunId: 'run-1',
    signal: new AbortController().signal,
    log: async (entry: Readonly<{ message: string }>) => { logs.push(entry.message) },
    progress: async () => undefined,
    result: async (outcome: Record<string, unknown>) => { results.push(outcome) }
  }
}

describe('option skew wiring: late calendar database and single active wiring', () => {
  it('writes options-expiry rows through a database resolved at write time', async () => {
    const dataDir = await tempDir()
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    try {
      const jobRuntime = jobRuntimeStub()
      const wiring = wireOptionSkew({
        productId: PRODUCT_ID,
        jobId: JOB_ID,
        jobRuntime: jobRuntime as never,
        platformFetch: deribitChainFetch(Date.now()) as never,
        dataDir,
        isEnabled: async () => true,
        onReady: () => undefined,
        expiryDatabase: () => storage.database
      })
      await wiring.ready
      const logs: string[] = []
      const results: Array<Record<string, unknown>> = []
      await handlerOf(jobRuntime)!({}, handlerContext(logs, results))

      expect(readOptionsExpiryMonthSchedule(storage.database).length).toBeGreaterThan(0)
      expect(results[0]).toMatchObject({ counts: { succeeded: 1, failed: 0 } })
    } finally {
      storage.close()
    }
  })

  it('reports unavailable when the calendar database read port is missing, instead of a silent success', async () => {
    const dataDir = await tempDir()
    const jobRuntime = jobRuntimeStub()
    const wiring = wireOptionSkew({
      productId: PRODUCT_ID,
      jobId: JOB_ID,
      jobRuntime: jobRuntime as never,
      platformFetch: deribitChainFetch(Date.now()) as never,
      dataDir,
      isEnabled: async () => true,
      onReady: () => undefined,
      expiryDatabase: () => undefined
    })
    await wiring.ready
    const logs: string[] = []
    const results: Array<Record<string, unknown>> = []
    await handlerOf(jobRuntime)!({}, handlerContext(logs, results))

    expect(logs.some((line) => line.includes('calendar-database-unavailable'))).toBe(true)
    expect(results[0]).toMatchObject({
      counts: { succeeded: 0, failed: 1, skipped: 0 },
      reasonCode: expect.stringContaining('calendar-database-unavailable')
    })
  })

  it('keeps a single active runtime when wired again for the same data directory', async () => {
    const dataDir = await tempDir()
    const jobRuntime = jobRuntimeStub()
    const firstReady = vi.fn()
    const secondReady = vi.fn()
    const fetchImpl = deribitChainFetch(Date.now()) as never
    const first = wireOptionSkew({
      productId: PRODUCT_ID, jobId: JOB_ID, jobRuntime: jobRuntime as never,
      platformFetch: fetchImpl, dataDir, isEnabled: async () => true, onReady: firstReady
    })
    const second = wireOptionSkew({
      productId: PRODUCT_ID, jobId: JOB_ID, jobRuntime: jobRuntime as never,
      platformFetch: fetchImpl, dataDir, isEnabled: async () => true, onReady: secondReady
    })
    await Promise.all([first.ready, second.ready])

    expect(jobRuntime.registerHandler).toHaveBeenCalledTimes(1)
    expect(firstReady).toHaveBeenCalledTimes(1)
    expect(secondReady).toHaveBeenCalledTimes(1)
  })
})
