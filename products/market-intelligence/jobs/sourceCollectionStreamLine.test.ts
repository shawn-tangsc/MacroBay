import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import type { JobContext, JobHandler, JobRuntime } from '@platform/jobs'

import type { IntelligencePipeline } from '../../../tools/test-setup/intelligencePipelineTestSupport'
import { createWorkLogStore, type WorkLogStore } from '@platform/agent-hall'
import { INTELLIGENCE_COLLECT_SOURCE_JOB, createSourceCollectionStreamLineDeps, registerIntelligenceJobs, sourceCollectionActorOf, beginSourceCollectionStreamLine } from '@capabilities/data-sources'
import type { HallStreamLanguage } from '@platform/agent-hall'
import { agentRoles } from '../catalogs/agentRoleCatalog'
import { beginCalendarCollectionStreamLine, resetHallStreamLanguageForTests } from '@capabilities/event-watch'
import { resolveProductTextKey } from '../desktop/shared/i18n/productTextTable'

const roleNameOf = (actorKey: string, language: HallStreamLanguage): string | undefined => {
  const role = agentRoles.find((candidate) => candidate.agentId === actorKey)
  return role === undefined ? undefined : language === 'en-US' ? role.en : role.zh
}
const streamDeps = createSourceCollectionStreamLineDeps({ roleNameOf })

/** 产品装配原先的注入壳：源名走产品文案表，流水行走采集底座。 */
const beginCalendarStream = (sourceId: string) => beginCalendarCollectionStreamLine(sourceId, {
  resolveSourceName: (language, key) => resolveProductTextKey(language, key),
  beginSourceCollectionStreamLine: (input) => beginSourceCollectionStreamLine(input, streamDeps)
})

/**
 * 定时采集只进 zsh 流水、不进任务列表（用户 2026-12-18 口径）：
 * 真实 store 下跑一轮采集成功/失败 → 流水各多一行（含角色名、源名、结果/原因），工作记录表不新增行。
 */

let database: DatabaseSync | undefined
afterEach(() => {
  resetHallStreamForTests()
  resetHallStreamLanguageForTests()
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
  registerIntelligenceJobs(jobRuntime, { productId: 'market-intelligence', pipeline, roleNameOf })
  return handlers.get(INTELLIGENCE_COLLECT_SOURCE_JOB)!
}

function freshStore(): { store: WorkLogStore } {
  database = new DatabaseSync(':memory:')
  return { store: createWorkLogStore(database) }
}

describe('源 → 该能力主代理人（只用于流水里取角色名）', () => {
  it('按源归属到主代理人，未知源不硬配', () => {
    expect(sourceCollectionActorOf('coindesk-rss')).toBe('zodiac-monkey')
    expect(sourceCollectionActorOf('alternative-fear-greed')).toBe('zodiac-tiger')
    expect(sourceCollectionActorOf('defillama-stablecoins')).toBe('zodiac-goat')
    expect(sourceCollectionActorOf('binance-futures-positioning')).toBe('zodiac-dog')
    expect(sourceCollectionActorOf('fred')).toBe('zodiac-dragon')
    expect(sourceCollectionActorOf('binance-spot-market')).toBe('zodiac-rat')
    expect(sourceCollectionActorOf('macro-calendar-narwhal-holidays')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('macro-calendar-fed')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('macro-calendar-bea')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('macro-calendar-bls')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('not-a-source')).toBeUndefined()
  })
})

describe('一轮采集：zsh 流水一行，工作记录不新增', () => {
  it('成功：流水出现「申猴 · 定时采集 · CoinDesk RSS · 完成 · 新增 2 条」，任务列表不新增', async () => {
    resetHallStreamForTests()
    const { store } = freshStore()
    const collectHandler = collectHandlerOf(pipelineStub(vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 1, fetchedBytes: 30_000, parsed: 25, appended: 2, duplicates: 23 }
    }))))

    await collectHandler({ sourceId: 'coindesk-rss' }, contextOf('collect-run-ok'))

    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ routine: true })
    expect(lines[0]?.roleColor).toBeUndefined()
    expect(lines[0]?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(lines[0]?.parts?.map((part) => part.text).join('')).toBe(lines[0]?.text)
    expect(lines[0]?.text).toContain('申猴 · 定时采集 · CoinDesk RSS · 完成 · 新增 2 条')
    expect(lines[0]?.text).not.toContain('coindesk-rss')
    expect(lines[0]?.text).not.toContain('zodiac-')
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items).toHaveLength(0)
  })

  it('失败：流水出现「申猴 · 定时采集 · CoinDesk RSS · 失败 · feed unreachable」，任务列表不新增', async () => {
    resetHallStreamForTests()
    const { store } = freshStore()
    const collectHandler = collectHandlerOf(pipelineStub(vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 0, fetchedBytes: 0, parsed: 0, appended: 0, duplicates: 0 },
      reasonCode: 'collect-failed' as const,
      reason: 'feed unreachable'
    }))))

    await collectHandler({ sourceId: 'coindesk-rss' }, contextOf('collect-run-fail'))

    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ routine: true })
    expect(lines[0]?.roleColor).toBeUndefined()
    expect(lines[0]?.parts?.map((part) => part.text).join('')).toBe(lines[0]?.text)
    expect(lines[0]?.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
    expect(lines[0]?.text).toContain('申猴 · 定时采集 · CoinDesk RSS · 失败 · feed unreachable')
    expect(lines[0]?.text).not.toContain('coindesk-rss')
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items).toHaveLength(0)
  })

  it('失败原因里再出现「失败」也不误染：只有状态下那个词是 failure 段', async () => {
    resetHallStreamForTests()
    const { store } = freshStore()
    const collectHandler = collectHandlerOf(pipelineStub(vi.fn(async () => ({
      queuedJobs: [] as string[],
      counts: { httpCalls: 0, fetchedBytes: 0, parsed: 0, appended: 0, duplicates: 0 },
      reasonCode: 'collect-failed' as const,
      reason: '上游失败: feed unreachable'
    }))))

    await collectHandler({ sourceId: 'coindesk-rss' }, contextOf('collect-run-fail-reason'))

    const line = readHallLines()[0]!
    expect(line.routine).toBe(true)
    const parts = line.parts ?? []
    expect(parts.filter((part) => part.kind === 'failure')).toHaveLength(1)
    expect(parts.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
    const failureIndex = parts.findIndex((part) => part.kind === 'failure')
    expect(parts[failureIndex - 1], '失败词前一段应是状态位前缀，而不是理由里的第二个「失败」').toEqual({
      kind: 'result',
      text: '申猴 · 定时采集 · CoinDesk RSS · '
    })
    expect(parts[failureIndex + 1]).toEqual({ kind: 'result', text: ' · 上游失败: feed unreachable' })
    expect(parts.map((part) => part.text).join('')).toBe(line.text)
    expect(line.text).toContain('上游失败: feed unreachable')
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items).toHaveLength(0)
  })
})

describe('日历源（丑牛）：每源每轮一行，源名取设置表，不写工作记录', () => {
  it('完成：丑牛 · 定时采集 · 源名 · 完成；不写工作记录', () => {
    resetHallStreamForTests()
    const { store } = freshStore()
    beginCalendarStream('macro-calendar-fed').finish()
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ routine: true })
    expect(lines[0]?.roleColor).toBeUndefined()
    expect(lines[0]?.text).toBe('丑牛 · 定时采集 · 美联储官方日程 · 完成')
    expect(lines[0]?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items).toHaveLength(0)
  })

  it('有计数时带新增条数；同一轮重复结算只写一行', () => {
    resetHallStreamForTests()
    const stream = beginCalendarStream('macro-calendar-0xrouter-economic-data')
    stream.finish({ counts: { appended: 3 } })
    stream.finish({ counts: { appended: 9 } })
    stream.fail({ reason: 'late failure' })
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toBe('丑牛 · 定时采集 · 市场日历 · 经济数据 · 完成 · 新增 3 条')
  })

  it('失败：只有状态词是 failure 段，理由里出现同一个词不误染', () => {
    resetHallStreamForTests()
    beginCalendarStream('macro-calendar-bea').fail({ reason: '上游失败: 超时' })
    const line = readHallLines()[0]!
    expect(line.routine).toBe(true)
    expect(line.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
    expect(line.text).toBe('丑牛 · 定时采集 · BEA 官方发布 · 失败 · 上游失败: 超时')
    expect(line.parts?.map((part) => part.text).join('')).toBe(line.text)
  })

  it('跳过/已停用：有对应行与原因，不写工作记录，也不染失败红', () => {
    resetHallStreamForTests()
    const { store } = freshStore()
    beginCalendarStream('macro-calendar-narwhal-holidays').skip({ reasonCode: 'reader-disabled' })
    const line = readHallLines()[0]!
    expect(line.routine).toBe(true)
    expect(line.text).toBe('丑牛 · 定时采集 · Narwhal 休市日历 · 已跳过 · 这个数据源已停用')
    expect(line.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items).toHaveLength(0)
  })
})
