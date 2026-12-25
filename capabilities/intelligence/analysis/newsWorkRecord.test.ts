import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'
import { actorDeclarationOf } from '@platform/agent-hall'
import { seedConclusionWorkLogRow } from '@platform/agent-hall/store/workLogTestSeed'

import type { NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import { newsWorkLogRunContentProvider } from '../store/workLogNewsContent'
import { intelligenceAnalysisHookContributions } from './hooks'
import { configureIntelligenceRuntimeForTests } from './newsSentimentSnapshot'
import { buildNewsWorkRecord } from './newsWorkRecord'

/**
 * §4.1.15 / W2：intelligence 的殿行内容（`newsWorkLogContentOfRun` + `newsJudgementOf`）在能力入口
 * 交成 `buildWorkRecord` 与平台 `WorkLogRunContentProvider` 规范入参。
 *
 * 期望值取切前实跑 golden（`__fixtures__/golden/workRecord.golden.json`），不手写：
 * 两条路（钩子按上下文拼 / DB 路径按运行摘要拼）必须产出同一份 `titleParams`/`payload`。
 */

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const input = readGolden<Readonly<Record<string, any>>>('input.golden.json')
const validateGolden = readGolden<readonly Readonly<{ name: string; verdict: Record<string, any> }>[]>('validate.golden.json')
const persistGolden = readGolden<Readonly<Record<string, any>>>('persist.golden.json')
const workRecordGolden = readGolden<Readonly<Record<string, any>>>('workRecord.golden.json')
const acceptedOutput = validateGolden.find(entry => entry.name === 'valid')!.verdict.value
const judgement = workRecordGolden.judgement as NewsWorkLogJudgement

function clearRuntime(): void {
  configureIntelligenceRuntimeForTests(undefined)
}

function configureJudgementLookup(
  lookup: ((itemId: string) => NewsWorkLogJudgement | undefined) = (itemId) =>
    itemId === input.snapshot.trigger.itemId ? judgement : undefined
): void {
  configureIntelligenceRuntimeForTests({
    ownData: {
      listItems: () => [],
      listRevisions: () => [],
      latestNewsSentiment: () => undefined,
      evidence: {
        getEvidenceExcerpt: async () => ({
          evidenceRefs: [],
          data: { evidenceRef: { evidenceRefId: '', sourceId: '' } }
        })
      },
      repository: { getEventGroup: () => undefined, listRuns: () => [], listSnapshots: () => [] },
      newsJudgementOf: lookup
    },
    ports: { productId: 'market-intelligence' }
  })
}

function context(overrides: Readonly<Record<string, unknown>> = {}): AnalysisWorkRecordContext {
  return {
    run: input.run as never,
    now: input.snapshot.asOf,
    timeZone: input.timeZone,
    snapshot: input.snapshot as never,
    output: acceptedOutput,
    ...overrides
  } as never
}

function databaseWithSummary(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  seedConclusionWorkLogRow(database, {
    runId: String(input.run.id),
    summary: persistGolden.summary as Readonly<Record<string, unknown>>
  })
  return database
}

function providerInput(database: DatabaseSync, overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    database,
    runId: String(input.run.id),
    status: 'succeeded' as const,
    triggerKey: String(input.run.triggerKey),
    queuedAt: String(input.run.queuedAt),
    ...overrides
  }
}

afterEach(clearRuntime)

describe('W2 intelligence buildWorkRecord / 内容 provider', () => {
  it('buildWorkRecord 与 golden 殿行内容一致，只产内容、不带写库副作用', () => {
    configureJudgementLookup()
    const record = buildNewsWorkRecord(context())!
    expect(record.actorKey).toBe('zodiac-monkey')
    expect(record.workKey).toBe(`run:${String(input.run.id)}`)
    expect(record.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction')
    expect(record.moduleId).toBe('news-sentiment')
    expect(record.detailRef).toEqual({ runId: input.run.id })
    expect(record.titleParams).toEqual(workRecordGolden.row.titleParams)
    expect(record.payload).toEqual(workRecordGolden.row.payload)
  })

  it('run 绑定白尾/朱尾时 actorKey 与 titleKey 用实际作者，workKey/detailRef 不变，声明可解析', () => {
    configureJudgementLookup()
    for (const [agentId, titleKey] of [
      ['zodiac-monkey-news-a', 'pages.intelligence.portal.dashboard.workLog.title.monkeyNewsA.aiAction'],
      ['zodiac-monkey-news-b', 'pages.intelligence.portal.dashboard.workLog.title.monkeyNewsB.aiAction'],
      ['zodiac-monkey-fetch', 'pages.intelligence.portal.dashboard.workLog.title.monkeyFetch.aiAction'],
      ['zodiac-monkey-digest', 'pages.intelligence.portal.dashboard.workLog.title.monkeyDigest.aiAction']
    ] as const) {
      const record = buildNewsWorkRecord(context({
        run: { ...(input.run as Record<string, unknown>), assignedAuthorAgentId: agentId }
      }))!
      expect(record.actorKey).toBe(agentId)
      expect(record.titleKey).toBe(titleKey)
      expect(record.workKey).toBe(`run:${String(input.run.id)}`)
      expect(record.detailRef).toEqual({ runId: input.run.id })
      expect(actorDeclarationOf(agentId)?.titleKeys).toEqual([titleKey])
    }
  })

  it('旧新闻 run 回填 assignedAuthorAgentId=zodiac-monkey 时仍按申猴写 actorKey/titleKey', () => {
    configureJudgementLookup()
    const record = buildNewsWorkRecord(context({
      run: { ...(input.run as Record<string, unknown>), assignedAuthorAgentId: 'zodiac-monkey' }
    }))!
    expect(record.actorKey).toBe('zodiac-monkey')
    expect(record.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction')
    expect(record.workKey).toBe(`run:${String(input.run.id)}`)
  })

  it('能力入口导出的 provider 走平台标准入参，与 buildWorkRecord 同一份对象/摘要', () => {
    configureJudgementLookup()
    const record = buildNewsWorkRecord(context())!
    const database = databaseWithSummary()
    try {
      const content = newsWorkLogRunContentProvider(providerInput(database, { newsJudgementOf: () => judgement }))
      expect(content).toEqual(workRecordGolden.row)
      expect(content?.titleParams).toEqual(record.titleParams)
      expect(content?.payload).toEqual(record.payload)
    } finally {
      database.close()
    }
  })

  it('别人的线、缺 itemId、缺判定读口或读空的都返回 undefined，不造字', () => {
    configureJudgementLookup()
    const otherRun = { ...input.run, analysisKind: 'market', triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state' }
    expect(buildNewsWorkRecord(context({ run: otherRun }))).toBeUndefined()
    const noTrigger = { ...input.snapshot, trigger: undefined }
    expect(buildNewsWorkRecord(context({ snapshot: noTrigger }))).toBeUndefined()

    clearRuntime()
    expect(buildNewsWorkRecord(context())).toBeUndefined()
    configureJudgementLookup(() => undefined)
    expect(buildNewsWorkRecord(context())).toBeUndefined()
    configureJudgementLookup(() => { throw new Error('store-unavailable') })
    expect(buildNewsWorkRecord(context())).toBeUndefined()

    const database = databaseWithSummary()
    try {
      expect(newsWorkLogRunContentProvider(providerInput(database))).toBeUndefined()
      expect(newsWorkLogRunContentProvider(providerInput(database, { runId: 'run-missing' }))).toBeUndefined()
    } finally {
      database.close()
    }
  })

  it('base 挂上 buildWorkRecord', () => {
    expect(intelligenceAnalysisHookContributions[0]?.base?.buildWorkRecord).toBe(buildNewsWorkRecord)
  })
})
