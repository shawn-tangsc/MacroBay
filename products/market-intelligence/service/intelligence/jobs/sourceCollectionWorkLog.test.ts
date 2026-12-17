import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { JobContext, JobHandler, JobRuntime } from '@platform/jobs'

import type { IntelligencePipeline } from '../application/intelligencePipeline'
import { createWorkLogStore, type WorkLogStore } from '../store/workLogStore'
import { INTELLIGENCE_COLLECT_SOURCE_JOB } from './intelligenceJobIds'
import { registerIntelligenceJobs } from './registerIntelligenceJobs'
import { sourceCollectionActorOf } from './sourceCollectionWorkLog'

/**
 * 定时采集留痕（§9.10 必补①）：真实 store 下跑一轮采集，殿上出现该能力主代理人的
 * start → finish/fail；成功与失败路径各一条，且一轮只写一条链、不重复。
 */

let database: DatabaseSync | undefined
afterEach(() => {
  database?.close()
  database = undefined
})

function contextOf(jobRunId: string): JobContext {
  return {
    jobRunId,
    signal: new AbortController().signal,
    log: vi.fn(async () => undefined),
    progress: vi.fn(async () => undefined),
    result: vi.fn(async () => undefined)
  }
}

function pipelineStub(collectSource: IntelligencePipeline['collectSource']): IntelligencePipeline {
  return {
    collectSource,
    listItems: vi.fn(() => []),
    normalizeRawRecords: vi.fn()
  } as unknown as IntelligencePipeline
}

function collectHandlerOf(pipeline: IntelligencePipeline): JobHandler {
  const handlers = new Map<string, JobHandler>()
  const jobRuntime = {
    registerHandler(handlerId: string, handler: JobHandler) { handlers.set(handlerId, handler) },
    enqueueDefinition: vi.fn(async () => ({ id: 'run' }))
  } as unknown as JobRuntime
  registerIntelligenceJobs(jobRuntime, { pipeline })
  return handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!
}

describe('源 → 该能力主代理人', () => {
  it('按源归属到主代理人，未知源不硬配', () => {
    expect(sourceCollectionActorOf('coindesk-rss')).toBe('zodiac-monkey')
    expect(sourceCollectionActorOf('alternative-fear-greed')).toBe('zodiac-tiger')
    expect(sourceCollectionActorOf('defillama-stablecoins')).toBe('zodiac-goat')
    expect(sourceCollectionActorOf('binance-futures-positioning')).toBe('zodiac-dog')
    expect(sourceCollectionActorOf('fred')).toBe('zodiac-dragon')
    expect(sourceCollectionActorOf('binance-spot-market')).toBe('zodiac-rat')
    expect(sourceCollectionActorOf('macro-calendar-narwhal-holidays')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('not-a-source')).toBeUndefined()
  })
})

describe('一轮采集在真实 store 上的留痕', () => {
  it('成功：start → finish 两行，殿上折叠后是一条该能力的 succeeded', async () => {
    database = new DatabaseSync(':memory:')
    const store: WorkLogStore = createWorkLogStore(database)
    const collectHandler = collectHandlerOf(pipelineStub(vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 1, fetchedBytes: 30_000, parsed: 25, appended: 2, duplicates: 23 }
    }))))

    await collectHandler({ sourceId: 'coindesk-rss' }, contextOf('collect-run-ok'))

    const workKey = 'collect:coindesk-rss:collect-run-ok'
    const chain = store.detail(workKey)
    expect(chain.items.map((item) => item.status)).toEqual(['running', 'succeeded'])
    expect(chain.items.map((item) => item.actorKey)).toEqual(['zodiac-monkey', 'zodiac-monkey'])
    const terminal = chain.items.at(-1)
    expect(terminal?.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.monkey.sourceCollection')
    expect(terminal?.titleParams).toMatchObject({ source: 'CoinDesk RSS' })
    expect(terminal?.payload).toMatchObject({
      sourceId: 'coindesk-rss',
      counts: { httpCalls: 1, fetchedBytes: 30_000, parsed: 25, appended: 2, duplicates: 23 }
    })
    expect(terminal?.payload?.window).toMatchObject({
      startedAt: expect.any(String),
      endedAt: expect.any(String)
    })

    const page = store.list({ reportableOnly: false, includeUnproductive: true })
    const folded = page.items.filter((item) => item.workKey === workKey)
    expect(folded).toHaveLength(1)
    expect(folded[0]).toMatchObject({ actorKey: 'zodiac-monkey', status: 'succeeded' })
  })

  it('失败：start → fail 两行，带原因与条数；一轮仍只有一条链', async () => {
    database = new DatabaseSync(':memory:')
    const store: WorkLogStore = createWorkLogStore(database)
    const collectHandler = collectHandlerOf(pipelineStub(vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 0, fetchedBytes: 0, parsed: 0, appended: 0, duplicates: 0 },
      reasonCode: 'collect-failed' as const,
      reason: 'feed unreachable'
    }))))

    await collectHandler({ sourceId: 'coindesk-rss' }, contextOf('collect-run-fail'))

    const workKey = 'collect:coindesk-rss:collect-run-fail'
    const chain = store.detail(workKey)
    expect(chain.items.map((item) => item.status)).toEqual(['running', 'failed'])
    const terminal = chain.items.at(-1)
    expect(terminal?.payload).toMatchObject({
      sourceId: 'coindesk-rss',
      counts: { httpCalls: 0, fetchedBytes: 0, parsed: 0, appended: 0, duplicates: 0 },
      reason: 'feed unreachable',
      reasonCode: 'collect-failed'
    })
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items.filter((item) => item.workKey === workKey)).toHaveLength(1)
  })
})
