import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'
import {
  createMacroCalendarSqlite,
  migrateMacroCalendarSchema,
  readOptionsExpiryMonthSchedule
} from '@capabilities/event-watch'
import { sentimentReadPorts } from '../public-query/sentimentReadPorts'
import { buildOptionSkewChainFixture } from '../option-skew/optionSkewChainFixture'
import { OPTION_SKEW_COLLECT_JOB_ID } from '../option-skew/optionSkewJobId'
import { configureSentimentRuntime, sentimentOnSourceEnabledChanged, sentimentOptionSkewProbe } from './configureSentimentRuntime'

const AS_OF = '2026-11-20T12:00:00.000Z'
const DAYS = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'sentiment-runtime-'))
}

function pipelineData() {
  return {
    listMetricEvents: () => DAYS.map((day, index) => ({
      metricEventId: `metric-${day}`, itemId: `item-${day}`, sourceId: 'alternative-fear-greed',
      metricKey: 'FEAR_GREED_INDEX', metricName: 'Fear & Greed Index', metricKind: 'fear-greed',
      actual: 20 + index, releaseTime: `${day}T00:00:00.000Z`,
      comparisonBasis: 'level', surpriseDirection: 'unknown', metricVersion: 'v1'
    })),
    listItems: () => DAYS.map((day) => ({
      itemId: `item-${day}`, primaryRawRecordId: `raw-${day}`, canonicalDedupeKey: `dedupe-${day}`,
      sourceId: 'alternative-fear-greed', eventType: 'metric', title: 'Fear & Greed', sourceCategory: 'metric',
      sourceTrust: 'aggregator', detectedAt: `${day}T00:00:00.000Z`, timelineStatus: 'evaluated', normalizerVersion: 'v1'
    }))
  }
}

function jobRuntimeStub() {
  return {
    registerHandler: vi.fn(),
    setSchedule: vi.fn(),
    removeSchedule: vi.fn(),
    enqueueManual: vi.fn(async () => undefined)
  }
}

function deribitChainFetch(nowMs: number): typeof fetch {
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
  return (async (url: string) => {
    if (String(url).includes('currency=ETH')) return new Response('{}', { status: 503 })
    if (String(url).includes('get_instruments')) {
      return new Response(JSON.stringify({ result: instruments }), { status: 200 })
    }
    if (String(url).includes('get_book_summary_by_currency')) {
      return new Response(JSON.stringify({ result: summaries }), { status: 200 })
    }
    if (String(url).includes('get_index_price')) {
      return new Response(JSON.stringify({ result: { index_price: 90_000 } }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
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

afterEach(() => {
  configureSentimentRuntime(undefined)
})

describe('sentiment unified runtime: option skew self-wiring', () => {
  it('builds the option-skew wiring from unified ports and resolves the calendar database late', async () => {
    const dataDir = await tempDir()
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    try {
      const jobRuntime = jobRuntimeStub()
      let backend: { database: typeof storage.database } | undefined
      const profile = { enabled: true }
      const runtime = configureSentimentRuntime({
        productId: 'market-intelligence',
        dataDir,
        now: () => new Date().toISOString(),
        readPorts: createCapabilityReadPortLookup([
          {
            capabilityId: 'intelligence',
            readPorts: {
              ...pipelineData(),
              sourceProfileStore: {
                resolveProfile: async (sourceId: string) => ({ enabled: sourceId === 'deribit-options' ? profile.enabled : false })
              }
            }
          },
          {
            capabilityId: 'event-watch',
            readPorts: { calendarBackend: () => backend }
          }
        ]),
        jobRuntime: jobRuntime as never,
        platformFetch: deribitChainFetch(Date.now())
      })
      expect(runtime).toBeDefined()
      await runtime!.start()

      // The read port is configured from the intelligence pipeline: the snapshot query now answers.
      await expect(sentimentReadPorts.queryFearGreedSnapshot({ asOf: AS_OF })).resolves.toMatchObject({
        state: 'available', score: 24
      })
      expect(jobRuntime.registerHandler).toHaveBeenCalledWith(OPTION_SKEW_COLLECT_JOB_ID, expect.any(Function))
      expect(jobRuntime.setSchedule).toHaveBeenCalledWith(expect.objectContaining({ id: OPTION_SKEW_COLLECT_JOB_ID }))
      expect(sentimentOptionSkewProbe()).toBeTypeOf('function')

      // The calendar backend is absent at start and appears later: the write resolves it per call.
      backend = { database: storage.database }
      const logs: string[] = []
      const results: Array<Record<string, unknown>> = []
      await handlerOf(jobRuntime)!({}, handlerContext(logs, results))
      expect(readOptionsExpiryMonthSchedule(storage.database).length).toBeGreaterThan(0)
      expect(results[0]).toMatchObject({ counts: { succeeded: 1, failed: 0 } })
    } finally {
      storage.close()
    }
  })

  it('reports options-expiry unavailable when the event-watch read port never appears', async () => {
    const dataDir = await tempDir()
    const jobRuntime = jobRuntimeStub()
    const runtime = configureSentimentRuntime({
      productId: 'market-intelligence',
      dataDir,
      now: () => new Date().toISOString(),
      readPorts: createCapabilityReadPortLookup([
        {
          capabilityId: 'intelligence',
          readPorts: {
            ...pipelineData(),
            sourceProfileStore: { resolveProfile: async () => ({ enabled: true }) }
          }
        }
      ]),
      jobRuntime: jobRuntime as never,
      platformFetch: deribitChainFetch(Date.now())
    })
    await runtime!.start()

    const logs: string[] = []
    const results: Array<Record<string, unknown>> = []
    await handlerOf(jobRuntime)!({}, handlerContext(logs, results))
    expect(logs.some((line) => line.includes('calendar-database-unavailable'))).toBe(true)
    expect(results[0]).toMatchObject({
      counts: { succeeded: 0, failed: 1, skipped: 0 },
      reasonCode: expect.stringContaining('calendar-database-unavailable')
    })
  })

  it('arms the schedule and runs a round when the deribit-options source is switched on', async () => {
    const dataDir = await tempDir()
    const jobRuntime = jobRuntimeStub()
    const profile = { enabled: false }
    const runtime = configureSentimentRuntime({
      productId: 'market-intelligence',
      dataDir,
      now: () => new Date().toISOString(),
      readPorts: createCapabilityReadPortLookup([
        {
          capabilityId: 'intelligence',
          readPorts: {
            ...pipelineData(),
            sourceProfileStore: { resolveProfile: async () => ({ enabled: profile.enabled }) }
          }
        }
      ]),
      jobRuntime: jobRuntime as never,
      platformFetch: deribitChainFetch(Date.now())
    })
    await runtime!.start()
    expect(jobRuntime.setSchedule).not.toHaveBeenCalled()

    profile.enabled = true
    sentimentOnSourceEnabledChanged('deribit-options')
    await vi.waitFor(() => {
      expect(jobRuntime.setSchedule).toHaveBeenCalledWith(expect.objectContaining({ id: OPTION_SKEW_COLLECT_JOB_ID }))
      expect(jobRuntime.enqueueManual).toHaveBeenCalledWith(OPTION_SKEW_COLLECT_JOB_ID)
    })
  })
})
