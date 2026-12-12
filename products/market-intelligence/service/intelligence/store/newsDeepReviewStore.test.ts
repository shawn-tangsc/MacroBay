import { describe, expect, it } from 'vitest'

import {
  NEWS_DEEP_REVIEW_DAILY_CAP,
  buildNewsDeepReviewPackage
} from '../../../contracts/newsDeepReviewPackage'
import { createNewsDeepReviewStore, deepReviewDayKeyOf } from './newsDeepReviewStore'

const TZ = 'Asia/Shanghai'
const NOW = '2026-12-12T10:00:00.000Z' // 本地 18:00

function pkgOf(overrides: Partial<Parameters<typeof buildNewsDeepReviewPackage>[0]> = {}) {
  const built = buildNewsDeepReviewPackage({
    runId: 'mi-ar-1',
    itemId: 'item-1',
    title: '参议院即将在停摆期限前数小时审议资金法案',
    createdAt: '2026-12-12T09:55:00.000Z',
    facts: '参议院将就资金法案投票，停摆期限临近。',
    tags: { eventKind: 'policy', impactTargets: ['macro'], entities: ['美国参议院'] },
    readings: [{ metric: '10Y 美国国债收益率', claimed: '4.1%', snapshotValue: '4.12%', verdict: 'match' }],
    marketImpacts: ['macro', 'crypto'],
    audience: { who: '持有美债与加密资产的人', valueLine: '停摆会改变短期风险定价。' },
    sourceUrl: 'https://example.com/news/1',
    snapshot: { asOf: '2026-12-12T09:50:00.000Z', factsCount: 3, evidenceCount: 2 },
    quickRead: '停摆风险抬升，短期波动加大。',
    reason: '关键数字与读数对不上，值得展开发稿。',
    ...overrides
  })
  if (built === undefined) throw new Error('package')
  return built
}

describe('深评选题包：形状', () => {
  it('身份四格缺一格就不出包（不造孤儿包）', () => {
    expect(buildNewsDeepReviewPackage({ runId: '', itemId: 'i', title: 't', createdAt: NOW })).toBeUndefined()
    expect(buildNewsDeepReviewPackage({ runId: 'r', itemId: 'i', title: '  ', createdAt: NOW })).toBeUndefined()
  })

  it('缺的块整块缺席：没有原文地址、没有读数就不带这两个键，包照出', () => {
    const pkg = pkgOf({ sourceUrl: '  ', readings: [] })
    expect('sourceUrl' in pkg).toBe(false)
    expect('readings' in pkg).toBe(false)
    expect(pkg.title).toContain('参议院')
  })

  it('空数组、空串一律当缺席：标签剩空对象时整块不写', () => {
    const pkg = pkgOf({ tags: { eventKind: ' ', impactTargets: [], entities: [] }, marketImpacts: [] })
    expect('tags' in pkg).toBe(false)
    expect('marketImpacts' in pkg).toBe(false)
  })
})

describe('深评选题包：转出与上限', () => {
  it('转出一条：落一行 transferred、待取列表里能取到整包', () => {
    const store = createNewsDeepReviewStore(':memory:')
    const pkg = pkgOf()
    const result = store.transfer({ package: pkg, now: NOW, timeZone: TZ })
    expect(result).toMatchObject({ state: 'transferred', reasonCode: 'transferred', transferredToday: 1 })
    expect(store.isTransferred(pkg.runId)).toBe(true)
    const pending = store.listPending()
    expect(pending).toHaveLength(1)
    expect(pending[0]?.package).toEqual(pkg)
    expect(pending[0]?.package.sourceUrl).toBe('https://example.com/news/1')
  })

  it('同一天第 3 条：不转、落 over-cap 并留原因；待取列表仍只有 2 条', () => {
    const store = createNewsDeepReviewStore(':memory:')
    for (const index of [1, 2]) {
      expect(store.transfer({ package: pkgOf({ runId: `mi-ar-${index}`, itemId: `item-${index}` }), now: NOW, timeZone: TZ }).state)
        .toBe('transferred')
    }
    const third = store.transfer({ package: pkgOf({ runId: 'mi-ar-3', itemId: 'item-3' }), now: NOW, timeZone: TZ })
    expect(third.state).toBe('over-cap')
    expect(third.reasonCode).toBe('daily-cap-reached')
    expect(store.stateOfRun('mi-ar-3')).toBe('over-cap')
    expect(store.isTransferred('mi-ar-3')).toBe(false)
    expect(store.listPending()).toHaveLength(NEWS_DEEP_REVIEW_DAILY_CAP)
  })

  it('同一个运行重复调用只留一行，不重复转出也不计额度', () => {
    const store = createNewsDeepReviewStore(':memory:')
    const pkg = pkgOf()
    const first = store.transfer({ package: pkg, now: NOW, timeZone: TZ })
    const again = store.transfer({ package: pkg, now: NOW, timeZone: TZ })
    expect(again).toEqual(first)
    expect(store.listPending()).toHaveLength(1)
  })

  it('上限按读者本地日算：本地跨零点后是新的一天', () => {
    const store = createNewsDeepReviewStore(':memory:')
    for (const index of [1, 2]) {
      expect(store.transfer({ package: pkgOf({ runId: `a-${index}`, itemId: `i-${index}` }), now: NOW, timeZone: TZ }).state)
        .toBe('transferred')
    }
    // 2026-12-12T16:30Z 是本地 12-13 00:30；同一天的上限不该继续压着它。
    const nextLocalDay = '2026-12-12T16:30:00.000Z'
    expect(deepReviewDayKeyOf(nextLocalDay, TZ)).toBe('2026-12-13')
    expect(store.transfer({ package: pkgOf({ runId: 'b-1', itemId: 'i-b1' }), now: nextLocalDay, timeZone: TZ }).state)
      .toBe('transferred')
  })

  it('巳蛇取走后不再出现在待取列表', () => {
    const store = createNewsDeepReviewStore(':memory:')
    const result = store.transfer({ package: pkgOf(), now: NOW, timeZone: TZ })
    store.markPicked(result.packageId, 'zodiac-snake', NOW)
    expect(store.listPending()).toHaveLength(0)
  })
})
