import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { NewsInterpretationRecord } from '../../../contracts/newsInterpretationContracts'
import { createNewsDeepReviewStore } from './newsDeepReviewStore'
import { createNewsDeepReviewRecorder } from './newsDeepReviewRecorder'
import type { NewsDeepReviewRunSummary } from './newsDeepReviewTransfer'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function summaryOf(transfer: boolean): NewsDeepReviewRunSummary {
  return {
    id: 'mi-as-1',
    analysisRunId: 'mi-ar-1',
    createdAt: '2026-12-12T15:09:00.000Z',
    conclusion: { summary: '第一段', change: '第二段', causalChain: '第三段' },
    newsInterpretation: {
      analysisKind: 'news', schemaVersion: 1, id: 'mi-as-1', runId: 'mi-ar-1', itemId: 'item-1',
      createdAt: '2026-12-12T15:09:00.000Z',
      what: { evidenceRefId: 'ev-1', actor: '', action: '资金法案将投票。', whyRelated: '', stance: 'neutral' },
      reading: { checks: [], contradiction: false, verdict: 'unrelated' },
      outlook: { direction: 'neutral', mechanism: '', watchFor: [], invalidation: { refKind: 'fact', factId: 'ev-1' } },
      gaps: [],
      deepReview: transfer ? { transfer: true, reason: '值得发稿' } : { transfer: false }
    } as unknown as NewsInterpretationRecord
  }
}

describe('深评转出回调（装配用）：失败不拖垮判读', () => {
  it('判是 → 真写一行；判否 → 什么都不写', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const log = vi.fn()
    const record = createNewsDeepReviewRecorder({ filePath: file, timeZone: 'Asia/Shanghai', log })
    record({ run: { id: 'mi-ar-1' }, summary: summaryOf(true), itemId: 'item-1', title: '资金法案投票' })
    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(1)
    record({ run: { id: 'mi-ar-2' }, summary: summaryOf(false), itemId: 'item-2', title: '另一条' })
    expect(log).toHaveBeenCalledWith('info', 'News deep review transfer', expect.objectContaining({
      marker: 'mi.news-deep-review', state: 'transferred'
    }))
  })

  it('store 打不开：只记一行 warn，回调空转、绝不抛', () => {
    const log = vi.fn()
    const record = createNewsDeepReviewRecorder({ filePath: '/dev/null/not-a-dir/x.sqlite', timeZone: 'Asia/Shanghai', log })
    expect(() => record({ run: { id: 'mi-ar-1' }, summary: summaryOf(true), itemId: 'item-1', title: 't' })).not.toThrow()
    expect(log).toHaveBeenCalledWith('warn', 'News deep review store unavailable', expect.objectContaining({
      marker: 'mi.news-deep-review', state: 'unavailable'
    }))
  })
})
