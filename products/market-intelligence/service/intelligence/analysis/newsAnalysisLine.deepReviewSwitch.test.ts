import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createNewsAnalysisLine, createNewsDeepReviewRecorder } from '@capabilities/intelligence'
import { createNewsDeepReviewStore } from '@capabilities/intelligence'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'
import { analysisModelVocabulary } from '../analysis-runtime/analysisModelVocabulary'
import { sourceAgentIdOfRun } from '../analysis-runtime/marketRuntimeLine'

const newsAnalysisLine = createNewsAnalysisLine({
  catalog: productSourceCatalogReader,
  vocabulary: analysisModelVocabulary,
  sourceAgentIdOfRun
})

/**
 * 深评实质转出开关在**一次判读跑完**这一层的效果（用户 2026-12-13：
 * 「暂时，不做实质的转，只给一个要转还是不要转的结论，留痕就好」）。
 *
 * 守两件能反向变红的事：
 * 1. 默认关：判读 persist 跑完（素材判「是」），`news_deep_review_package` **零新增行**；
 * 2. 把开关打开：同一条路照旧写一行——恢复不需要重写代码。
 *
 * 开关从 recorder 工厂走的是生产同一个默认值，不是这里另造一个假开关。
 */

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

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
  deepReview: { transfer: true as const, reason: '标题说开放，规则原文却写不认可也不反对' },
  gaps: []
}

const materials = {
  text: { title_zh: '某交易所转入 5 万枚 BTC', deep_review_reason: '标题说开放，规则原文却写不认可也不反对' },
  lists: {},
  numbers: { magnitude: 8 },
  booleans: { deep_review_transfer: true, deep_read: true },
  failed: [] as const
}

function depsWith(recordNewsDeepReview: (payload: never) => void) {
  return {
    signal: new AbortController().signal,
    repository: {
      commitSuccessfulAnalysis: vi.fn(),
      latestSummaryVersion: () => 0,
      recordPushOutcome: vi.fn()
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
    logPushDiagnostic: vi.fn(),
    recordNewsDeepReview
  }
}

async function persistOnce(recordNewsDeepReview: (payload: never) => void): Promise<void> {
  await newsAnalysisLine.persist(
    { id: 'mi-ar-1', eventGroupId: 'mi-eg-1', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' } as never,
    body as never,
    depsWith(recordNewsDeepReview) as never
  )
}

describe('一次判读跑完：深评包开关', () => {
  it('默认关：判「是」也只留结论，包表零新增行', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-line-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const record = createNewsDeepReviewRecorder({
      filePath: file, timeZone: 'UTC', materialsOf: () => materials
    })

    await persistOnce(record as never)

    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(0)
  })

  it('开关打开：同一条路照旧写一行', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-line-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const record = createNewsDeepReviewRecorder({
      filePath: file, timeZone: 'UTC', materialsOf: () => materials, transferEnabled: true
    })

    await persistOnce(record as never)

    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(1)
  })
})
