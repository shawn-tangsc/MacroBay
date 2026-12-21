import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { analysisToolBudgetPolicy } from '@platform/ai/analysis-run/run/toolBudget'
import { createNewsAnalysisLine } from '@capabilities/intelligence'
import { sourceCatalogReader as productSourceCatalogReader } from '@capabilities/data-sources/browser'
import { analysisModelVocabulary } from '../catalogs/analysisModelVocabulary'
import { sourceAgentIdOfRun } from './marketRuntimeLine'

const newsAnalysisLine = createNewsAnalysisLine({
  catalog: productSourceCatalogReader,
  vocabulary: analysisModelVocabulary,
  sourceAgentIdOfRun
})

/**
 * 判读推送的门槛读口：从编排器的 deps 一路透传到推送闸门（用户 2026-12-13）。
 *
 * 两件能反向变红的事：
 * 1. 装配处给了量级（`{ score: 26, magnitude: 7,sensitivity:'high'}`）→ 闸门放行，真的去调推送；
 * 2. 读口缺省 / 返回 undefined → **不推**，并留一行 `magnitude-absent` 诊断（不许拿 strength 兜底）。
 *
 * 为什么在 `newsAnalysisLine.persist` 这一层测：这就是编排器把 deps 交下来的那个对象面，
 * 少掉 any 一环的透传（deps 类型、orchestrator 的 spread、notify 工厂、runtime 入参），
 * 这里拿到的就是 undefined，第二组断言立刻红。
 */

const T0 = '2026-12-13T02:00:00.000Z'

const body = {
  analysisKind: 'news' as const,
  schemaVersion: 1 as const,
  what: {
    evidenceRefId: 'item-1', actor: '', action: '某交易所把 5 万枚 BTC 转入新钱包。',
    whyRelated: '影响 BTC 现货的托管与申赎通道。', stance: 'neutral' as const
  },
  reading: { checks: [], contradiction: false, verdict: 'supports' as const },
  outlook: {
    direction: 'neutral' as const,
    mechanism: '托管集中度上升，做市报价会先反应。',
    watchFor: [],
    invalidation: { refKind: 'instant' as const, at: T0 }
  },
  gaps: []
}

function persistWith(input: Readonly<{ newsPushMagnitudeOf?: (query: Readonly<{ eventGroupId: string; itemId?: string }>) => unknown }>) {
  const notify = vi.fn(async () => ({ state: 'pushed' as const }))
  const diagnose = vi.fn()
  const recordPushOutcome = vi.fn()
  const deps = {
    signal: new AbortController().signal,
    repository: {
      commitSuccessfulAnalysis: vi.fn(),
      latestSummaryVersion: () => 0,
      recordPushOutcome
    },
    snapshot: {
      asOf: T0,
      trigger: { itemId: 'item-1', factId: 'triggered-news:item-1' },
      facts: [{ factId: 'triggered-news:item-1', itemId: 'item-1', subjectLabel: '某交易所转入 5 万枚 BTC', value: '中性', evidenceRefId: 'item-1' }],
      evidenceRefs: []
    },
    now: T0,
    timeZone: 'UTC',
    idFactory: () => 'x',
    paragraphs: { summary: '某交易所把 5 万枚 BTC 转入新钱包。', change: '这次是新地址，不是既有托管方。', causalChain: '托管集中度上升，做市报价会先反应。' },
    notifyAnalysisConclusion: notify,
    logPushDiagnostic: diagnose,
    ...(input.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: input.newsPushMagnitudeOf })
  }
  return { deps, notify, diagnose, recordPushOutcome }
}

describe('判读推送门槛：量级读口透传到闸门', () => {
  it('给了「重大且市场会重估」的量级：闸门放行、真的调推送', async () => {
    const seen: unknown[] = []
    const { deps, notify } = persistWith({
      newsPushMagnitudeOf: (query) => {
        seen.push(query)
        return { score: 26, magnitude: 7,systemic: true, sensitivity: 'high' }
      }
    })
    await newsAnalysisLine.persist({ id: 'mi-ar-1', eventGroupId: 'mi-eg-1', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never, body as never, deps as never)

    // 读口拿到的入参就是编排器端口那三样（事件组 + 条目），不是别的形状。
    expect(seen).toEqual([{ eventGroupId: 'mi-eg-1', itemId: 'item-1' }])
    expect(notify).toHaveBeenCalledOnce()
  })

  it('申猴第一问的权重评分随判读记录带进来：分数够就用它推，不依赖旧评分库读口', async () => {
    const { deps, notify } = persistWith({})
    ;(body as { magnitude?: unknown }).magnitude = { score: 26, magnitude: 7, systemic: true, sensitivity: 'high' }
    try {
      await newsAnalysisLine.persist({ id: 'mi-ar-7', eventGroupId: 'mi-eg-7', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never, body as never, deps as never)
    } finally {
      delete (body as { magnitude?: unknown }).magnitude
    }
    expect(notify).toHaveBeenCalledOnce()
  })

  it('分数够、市场敏感度为中也推（用户 2026-12-16）', async () => {
    const { deps, notify } = persistWith({})
    ;(body as { magnitude?: unknown }).magnitude = { score: 25, magnitude: 7, systemic: true, sensitivity: 'medium' }
    try {
      await newsAnalysisLine.persist({ id: 'mi-ar-8', eventGroupId: 'mi-eg-8', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never, body as never, deps as never)
    } finally {
      delete (body as { magnitude?: unknown }).magnitude
    }
    expect(notify).toHaveBeenCalledOnce()
  })

  it('读口缺省（或返回 undefined）：不推，并留一行 magnitude-absent 诊断', async () => {
    const absent = persistWith({})
    await newsAnalysisLine.persist({ id: 'mi-ar-2', eventGroupId: 'mi-eg-2', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never, body as never, absent.deps as never)
    expect(absent.notify).not.toHaveBeenCalled()
    expect(absent.diagnose).toHaveBeenCalledWith(expect.objectContaining({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', stage: 'news-gate', reason: 'magnitude-absent' }))

    const undefinedValue = persistWith({ newsPushMagnitudeOf: () => undefined })
    await newsAnalysisLine.persist({ id: 'mi-ar-3', eventGroupId: 'mi-eg-3', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never, body as never, undefinedValue.deps as never)
    expect(undefinedValue.notify).not.toHaveBeenCalled()
    expect(undefinedValue.recordPushOutcome).toHaveBeenCalledWith(expect.objectContaining({ state: 'skipped', reason: 'magnitude-absent' }))
  })

  it('有量级但没过闸：同样不推，理由记 gate-not-met', async () => {
    const low = persistWith({ newsPushMagnitudeOf: () => ({ score: 17, magnitude: 6,sensitivity: 'high' }) })
    await newsAnalysisLine.persist({ id: 'mi-ar-4', eventGroupId: 'mi-eg-4', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never, body as never, low.deps as never)
    expect(low.notify).not.toHaveBeenCalled()
    expect(low.diagnose).toHaveBeenCalledWith(expect.objectContaining({ reason: 'gate-not-met' }))
  })

  it('手动按条解读不走量级闸：量级低也推（用户 2026-12-16）', async () => {
    const low = persistWith({ newsPushMagnitudeOf: () => ({ score: 11, magnitude: 4, sensitivity: 'low' }) })
    await newsAnalysisLine.persist({ id: 'mi-ar-5', eventGroupId: 'mi-eg-5', triggerKey: 'news.manual', moduleId: 'news-sentiment' } as never, body as never, low.deps as never)
    expect(low.notify).toHaveBeenCalledOnce()
    expect(low.recordPushOutcome).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'skipped' }))
  })

  it('手动按条解读即使没有量级读口也推', async () => {
    const absent = persistWith({})
    await newsAnalysisLine.persist({ id: 'mi-ar-6', eventGroupId: 'mi-eg-6', triggerKey: 'news.manual', moduleId: 'news-sentiment' } as never, body as never, absent.deps as never)
    expect(absent.notify).toHaveBeenCalledOnce()
  })

})

describe('工具预算的策略仍只有一处（顺带守住这一层没被别的常量顶掉）', () => {
  it('预算数字仍是 3/2/1 那一份', () => {
    expect(analysisToolBudgetPolicy.maxCalls).toBe(3)
  })
})

describe('四处转手：少任何一环，读口就到不了闸门', () => {
  const source = (patch: string): string => readFileSync(join(__dirname, patch), 'utf8')

  it('deps 类型、运行时 spread、通知工厂入参与透传都还在', () => {
    expect(source('analysisRuntimeDeps.ts')).toContain("newsPushMagnitudeOf?: import('./analysisLines').AnalysisLinePersistDeps['newsPushMagnitudeOf']")
    expect(source('analysisRuntime.ts')).toContain('...(deps.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: deps.newsPushMagnitudeOf }),')
    const wiring = source('../jobs/analysisReleaseNoticeWiring.ts')
    expect(wiring).toContain("newsPushMagnitudeOf?: import('../analysis-runtime/analysisLines').AnalysisLinePersistDeps['newsPushMagnitudeOf']")
    expect(wiring).toContain('...(input.newsPushMagnitudeOf === undefined ? {} : { newsPushMagnitudeOf: input.newsPushMagnitudeOf }),')
    // 装配根那一行：读口必须真的包着 store 接进来（不是只留一个类型字段）。
    const assembly = source('../service/intelligence/intelligenceModuleRuntimes.ts')
    // 装配根那一行：读口必须真的包着 store 接进来（不是只留一个类型字段），且每次现取当前 store。
    expect(assembly).toContain('newsPushMagnitudeOf: createNewsPushMagnitudeOf(() => newsSentimentExposure.store),')
    const wiringModule = source('../../../capabilities/intelligence/analysis/analysisNewsPushMagnitudeWiring.ts')
    expect(wiringModule).toContain('readNewsMagnitudeOf(store, query)')
  })
})
