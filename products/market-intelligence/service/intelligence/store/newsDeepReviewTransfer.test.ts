import { describe, expect, it } from 'vitest'

import type { NewsMaterials } from '@capabilities/intelligence'
import { createNewsDeepReviewStore } from './newsDeepReviewStore'
import { newsDeepReviewPackageOfRun, transferNewsDeepReview } from './newsDeepReviewTransfer'

const TZ = 'Asia/Shanghai'
const NOW = '2026-12-12T15:10:00.000Z' // 本地 23:10

/**
 * 深评选题包：用户 2026-12-13 定 **只从素材字段取**，不再从判读记录/整段正文二次解析。
 * 这里钉的正是「素材表里有什么就取什么、缺的不写」。
 */
const materialsOf = (overrides: Partial<NewsMaterials> = {}): NewsMaterials => ({
  text: {
    title: 'Senate funding bill vote',
    title_zh: '参议院即将表决资金法案',
    fact_text: '参议院将在停摆期限前数小时就资金法案投票。',
    event_kind: 'policy',
    audience: '持有美债与加密资产的人',
    economic_impact: '停摆会改变短期风险定价。',
    deep_review_reason: '关键数字对不上'
  },
  lists: { market: ['macro', 'crypto'], entity: ['美国参议院'] },
  numbers: { magnitude: 8 },
  booleans: { deep_review_transfer: true },
  sensitivity: 'high',
  failed: [],
  ...overrides
})

describe('深评选题包：素材字段 → 包（只认素材里的「转深评=是」）', () => {
  it('转深评：事实/标题/市场/实体/受众/理由都从素材取，缺的块不写', () => {
    const pkg = newsDeepReviewPackageOfRun({
      runId: 'mi-ar-1',
      itemId: 'item-1',
      createdAt: '2026-12-12T15:09:00.000Z',
      materials: materialsOf(),
      title: '参议院即将在停摆期限前数小时审议资金法案',
      sourceUrl: 'https://example.com/news/1',
      snapshot: { asOf: '2026-12-12T15:00:00.000Z', factsCount: 3, evidenceCount: 2 }
    })
    expect(pkg).toBeDefined()
    expect(pkg).toMatchObject({
      runId: 'mi-ar-1',
      itemId: 'item-1',
      createdAt: '2026-12-12T15:09:00.000Z',
      title: '参议院即将在停摆期限前数小时审议资金法案',
      facts: '参议院将在停摆期限前数小时就资金法案投票。',
      reason: '关键数字对不上',
      sourceUrl: 'https://example.com/news/1',
      marketImpacts: ['macro', 'crypto'],
      tags: { eventKind: 'policy', impactTargets: ['macro', 'crypto'], entities: ['美国参议院'] },
      audience: { who: '持有美债与加密资产的人', valueLine: '停摆会改变短期风险定价。' },
      snapshot: { asOf: '2026-12-12T15:00:00.000Z', factsCount: 3, evidenceCount: 2 }
    })
    // 素材里没有快评与逐条读数：这两块不写，不从别处解析凑出来。
    expect('quickRead' in (pkg ?? {})).toBe(false)
    expect('readings' in (pkg ?? {})).toBe(false)
  })

  it('没素材 / 素材里判否 → 一个包都不出', () => {
    expect(newsDeepReviewPackageOfRun({
      runId: 'mi-ar-1', itemId: 'item-1', createdAt: NOW, materials: undefined
    })).toBeUndefined()
    expect(newsDeepReviewPackageOfRun({
      runId: 'mi-ar-1',
      itemId: 'item-1',
      createdAt: NOW,
      materials: materialsOf({ booleans: { deep_review_transfer: false } })
    })).toBeUndefined()
  })

  it('缺字段不写键：只有标题与「转深评=是」，其余块整块缺席', () => {
    const pkg = newsDeepReviewPackageOfRun({
      runId: 'mi-ar-1',
      itemId: 'item-1',
      createdAt: NOW,
      materials: materialsOf({ text: { title_zh: '新闻标题' }, lists: {}, numbers: {}, booleans: { deep_review_transfer: true } })
    })
    expect(pkg?.title).toBe('新闻标题')
    for (const key of ['facts', 'sourceUrl', 'audience', 'marketImpacts', 'tags', 'reason']) {
      expect(key in (pkg ?? {}), key).toBe(false)
    }
  })

  it('标题优先级：线里给的 > 素材中文标题 > 素材原文标题', () => {
    const run = { runId: 'mi-ar-1', itemId: 'item-1', createdAt: NOW, materials: materialsOf() }
    expect(newsDeepReviewPackageOfRun({ ...run, title: '线给的标题' })?.title).toBe('线给的标题')
    expect(newsDeepReviewPackageOfRun(run)?.title).toBe('参议院即将表决资金法案')
    expect(newsDeepReviewPackageOfRun({
      ...run, materials: materialsOf({ text: { title: 'Original title' } })
    })?.title).toBe('Original title')
  })
})

describe('深评转出：接上库后的行为', () => {
  function runInput(runId: string): Parameters<typeof transferNewsDeepReview>[0]['run'] {
    return {
      runId,
      itemId: `item-${runId}`,
      createdAt: '2026-12-12T15:09:00.000Z',
      materials: materialsOf({ text: { title_zh: `新闻 ${runId}`, deep_review_reason: '值得发稿' } })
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

  it('判否 → 一行都不写', () => {
    const store = createNewsDeepReviewStore(':memory:')
    const result = transferNewsDeepReview({
      store,
      run: {
        runId: 'mi-ar-1',
        itemId: 'item-1',
        createdAt: NOW,
        materials: materialsOf({ booleans: { deep_review_transfer: false } })
      },
      now: NOW, timeZone: TZ
    })
    expect(result).toBeUndefined()
    expect(store.listPending()).toHaveLength(0)
  })

  it('同一天多条照转：store 不设上限（用户 2026-12-13 撤掉每日 2 条）', () => {
    const store = createNewsDeepReviewStore(':memory:')
    expect(transferNewsDeepReview({ store, run: runInput('r1'), now: NOW, timeZone: TZ })?.state).toBe('transferred')
    expect(transferNewsDeepReview({ store, run: runInput('r2'), now: NOW, timeZone: TZ })?.state).toBe('transferred')
    const third = transferNewsDeepReview({ store, run: runInput('r3'), now: NOW, timeZone: TZ })
    expect(third).toMatchObject({ state: 'transferred', reasonCode: 'transferred' })
    expect(store.listPending()).toHaveLength(3)
  })
})
