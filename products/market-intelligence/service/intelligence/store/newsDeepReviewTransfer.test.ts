import { describe, expect, it } from 'vitest'

import type { NewsInterpretationRecord } from '../../../contracts/newsInterpretationContracts'
import type { NewsWorkLogJudgement } from '../../../contracts/newsWorkLogContent'
import { createNewsDeepReviewStore } from './newsDeepReviewStore'
import {
  newsDeepReviewPackageOfRun,
  transferNewsDeepReview,
  type NewsDeepReviewRunSummary
} from './newsDeepReviewTransfer'

const TZ = 'Asia/Shanghai'
const NOW = '2026-12-12T15:10:00.000Z' // 本地 23:10

function recordOf(deepReview: NewsInterpretationRecord['deepReview']): NewsInterpretationRecord {
  return {
    analysisKind: 'news',
    schemaVersion: 1,
    id: 'mi-as-1',
    runId: 'mi-ar-1',
    itemId: 'item-1',
    createdAt: '2026-12-12T15:09:00.000Z',
    what: {
      evidenceRefId: 'ev-1',
      actor: '',
      action: '参议院将在停摆期限前数小时就资金法案投票。',
      whyRelated: '停摆会改变短期风险定价。',
      stance: 'neutral'
    },
    reading: { checks: [], contradiction: false, verdict: 'unrelated' },
    outlook: { direction: 'neutral', mechanism: '传导', watchFor: [], invalidation: { refKind: 'fact', factId: 'ev-1' } },
    gaps: [],
    ...(deepReview === undefined ? {} : { deepReview })
  } as unknown as NewsInterpretationRecord
}

function summaryOf(deepReview: NewsInterpretationRecord['deepReview']): NewsDeepReviewRunSummary {
  return {
    id: 'mi-as-1',
    analysisRunId: 'mi-ar-1',
    createdAt: '2026-12-12T15:09:00.000Z',
    conclusion: { summary: '第一段', change: '第二段', causalChain: '第三段' },
    newsInterpretation: recordOf(deepReview)
  }
}

const judgement: NewsWorkLogJudgement = {
  title: 'Senate funding bill vote',
  titleZh: '参议院即将表决资金法案',
  markets: ['macro', 'crypto'],
  audience: '持有美债与加密资产的人',
  valueLine: '停摆会改变短期风险定价。'
}

describe('深评选题包：判读记录 → 包（只认「转深评=是」）', () => {
  it('判是：出包，事实/快评/标题/市场/受众/理由都从记录与判定取', () => {
    const pkg = newsDeepReviewPackageOfRun({
      summary: summaryOf({ transfer: true, reason: '关键数字对不上' }),
      itemId: 'item-1',
      title: '参议院即将在停摆期限前数小时审议资金法案',
      sourceUrl: 'https://example.com/news/1',
      snapshot: { asOf: '2026-12-12T15:00:00.000Z', factsCount: 3, evidenceCount: 2 },
      judgement
    })
    expect(pkg).toBeDefined()
    expect(pkg).toMatchObject({
      runId: 'mi-ar-1',
      itemId: 'item-1',
      title: '参议院即将在停摆期限前数小时审议资金法案',
      facts: '参议院将在停摆期限前数小时就资金法案投票。',
      reason: '关键数字对不上',
      sourceUrl: 'https://example.com/news/1',
      quickRead: '第一段\n\n第二段\n\n第三段',
      marketImpacts: ['macro', 'crypto'],
      tags: { impactTargets: ['macro', 'crypto'] },
      audience: { who: '持有美债与加密资产的人', valueLine: '停摆会改变短期风险定价。' },
      snapshot: { asOf: '2026-12-12T15:00:00.000Z', factsCount: 3, evidenceCount: 2 }
    })
  })

  it('判否 / 判读缺失：一个包都不出，也不写「没转」的行', () => {
    expect(newsDeepReviewPackageOfRun({ summary: summaryOf({ transfer: false }), itemId: 'item-1' })).toBeUndefined()
    expect(newsDeepReviewPackageOfRun({ summary: summaryOf(undefined), itemId: 'item-1' })).toBeUndefined()
  })

  it('缺的块整块缺席：没有链接/判定/理由，包照出，不编空串', () => {
    // 标题是包的「对象」，没有对象交给巳蛇写不出任何东西：宁可这一条不转，也不出无主包。
    expect(newsDeepReviewPackageOfRun({ summary: summaryOf({ transfer: true }), itemId: 'item-1' })).toBeUndefined()
    const pkg = newsDeepReviewPackageOfRun({
      summary: summaryOf({ transfer: true }), itemId: 'item-1', title: '新闻标题'
    })
    expect(pkg).toBeDefined()
    expect('sourceUrl' in (pkg ?? {})).toBe(false)
    expect('audience' in (pkg ?? {})).toBe(false)
    expect('marketImpacts' in (pkg ?? {})).toBe(false)
    expect('readings' in (pkg ?? {})).toBe(false)
    expect('reason' in (pkg ?? {})).toBe(false)
  })

  it('标题优先级：线里给的 > 判定里的中文标题 > 原文标题', () => {
    const noTitle = newsDeepReviewPackageOfRun({
      summary: summaryOf({ transfer: true }), itemId: 'item-1', judgement
    })
    expect(noTitle?.title).toBe('参议院即将表决资金法案')
  })
})

describe('深评转出：接上库后的行为', () => {
  function runInput(runId: string): Parameters<typeof transferNewsDeepReview>[0]['run'] {
    return {
      summary: { ...summaryOf({ transfer: true, reason: '值得发稿' }), analysisRunId: runId },
      itemId: `item-${runId}`,
      title: `新闻 ${runId}`
    }
  }

  it('判是 → 落一行、待取可见；同一运行再来一次不重复', () => {
    const store = createNewsDeepReviewStore(':memory:')
    const first = transferNewsDeepReview({ store, run: runInput('r1'), now: NOW, timeZone: TZ })
    expect(first?.state).toBe('transferred')
    expect(store.listPending()).toHaveLength(1)
    const again = transferNewsDeepReview({ store, run: runInput('r1'), now: NOW, timeZone: TZ })
    expect(again?.packageId).toBe(first?.packageId)
    expect(store.listPending()).toHaveLength(1)
  })

  it('判否 → 一行都不写（连 over-cap 也不写）', () => {
    const store = createNewsDeepReviewStore(':memory:')
    const result = transferNewsDeepReview({
      store,
      run: { summary: summaryOf({ transfer: false }), itemId: 'item-1' },
      now: NOW, timeZone: TZ
    })
    expect(result).toBeUndefined()
    expect(store.listPending()).toHaveLength(0)
  })

  it('同日第 3 条 → store 记 daily-cap-reached，不排队', () => {
    const store = createNewsDeepReviewStore(':memory:')
    expect(transferNewsDeepReview({ store, run: runInput('r1'), now: NOW, timeZone: TZ })?.state).toBe('transferred')
    expect(transferNewsDeepReview({ store, run: runInput('r2'), now: NOW, timeZone: TZ })?.state).toBe('transferred')
    const third = transferNewsDeepReview({ store, run: runInput('r3'), now: NOW, timeZone: TZ })
    expect(third).toMatchObject({ state: 'over-cap', reasonCode: 'daily-cap-reached' })
    expect(store.listPending()).toHaveLength(2)
  })
})
