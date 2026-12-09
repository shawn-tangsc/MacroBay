import { describe, expect, it } from 'vitest'

import { fearGreedLegsOf, fearGreedQuestionsOf, fearGreedRerunOf, fearGreedSections, fearGreedWorkOf } from './analysisFearGreedWork'

/**
 * 寅虎工作记录（用户 2026-12-09）：三条验收逐条钉住。
 *
 * 这份记录是**事后事实**：它缺、它不一致，都不许影响发布（这里只测组装，不测发布决策）。
 */
const fact = (metric: string, value: number, observedAt = '2026-12-07T00:00:00.000Z') => ({
  metric, value, unit: null, observedAt
})

describe('六路证据的 state 与 direction', () => {
  it('gives a reading direction only when the leg was actually read', () => {
    const legs = fearGreedLegsOf({
      facts: [
        fact('fear-greed-index', 6),
        fact('fear-greed-change-points', -2),
        fact('option-skew-risk-reversal-points', 13.7),
        fact('option-skew-change-5d-points', -5.8),
        fact('funding-rate-percent', 0.01),
        fact('etf-net-flow-usd', -12000000),
        fact('current-usd', 160000000000),
        fact('change-1d-usd', -774700000)
      ],
      caveats: []
    })
    const byLeg = Object.fromEntries(legs.map(leg => [leg.leg, leg]))
    expect(byLeg.sentiment).toMatchObject({ state: 'available', direction: 'down', value: -2 })
    expect(byLeg['option-skew']).toMatchObject({ state: 'available', direction: 'down', value: -5.8 })
    expect(byLeg.funding).toMatchObject({ state: 'available', direction: 'up', value: 0.01 })
    expect(byLeg.etf).toMatchObject({ state: 'available', direction: 'down', value: -12000000, directionMetric: 'etf-net-flow-usd' })
    expect(byLeg.stablecoin).toMatchObject({ state: 'available', direction: 'down', value: -774700000 })
    // 舆情是文字读数，没有数值方向：即使读到也不编 direction；这里没有舆情读数、也没有缺口码 → missing。
    expect(byLeg.news).toMatchObject({ state: 'missing', direction: null })
  })

  it('keeps direction null for every leg that was not read — missing is never bearish', () => {
    const legs = fearGreedLegsOf({
      facts: [fact('fear-greed-index', 6), fact('fear-greed-change-points', -2)],
      caveats: ['option-skew-unavailable', 'news-sentiment-none-in-window']
    })
    const byLeg = Object.fromEntries(legs.map(leg => [leg.leg, leg]))
    expect(byLeg['option-skew']).toMatchObject({ state: 'unavailable', reasonCode: 'option-skew-unavailable', direction: null })
    // 「窗口外」不新造一档：六态里是 `empty` + 原因码。
    expect(byLeg.news).toMatchObject({ state: 'empty', reasonCode: 'news-sentiment-none-in-window', direction: null })
    // 既没读数也没缺口 = 这次没请求它（missing），不是「读不到」。
    expect(byLeg.funding).toMatchObject({ state: 'missing', direction: null })
    expect(byLeg.etf).toMatchObject({ state: 'missing', direction: null })
    expect(byLeg.stablecoin).toMatchObject({ state: 'missing', direction: null })
    // 每一条「缺」都不许出现 direction 具体值。
    for (const leg of legs.filter(leg => leg.state !== 'available')) expect(leg.direction).toBeNull()
  })

  it('separates “read but empty” from “could not read”', () => {
    const empty = fearGreedLegsOf({ facts: [], caveats: ['sentiment-not-computed-as-of'] })
    expect(empty.find(leg => leg.leg === 'sentiment')).toMatchObject({ state: 'empty', reasonCode: 'sentiment-not-computed-as-of', direction: null })
    const unreadable = fearGreedLegsOf({ facts: [], caveats: ['news-sentiment-unavailable'] })
    expect(unreadable.find(leg => leg.leg === 'news')).toMatchObject({ state: 'unavailable', reasonCode: 'news-sentiment-unavailable', direction: null })
  })
})

describe('四段语义声明', () => {
  it('maps each section to the existing key in the fixed order', () => {
    expect(fearGreedSections).toEqual([
      { key: 'bandMove', order: 1, mapsTo: 'previous' },
      { key: 'evidence', order: 2, mapsTo: 'judgement' },
      { key: 'verdict', order: 3, mapsTo: 'expectation' },
      { key: 'watch', order: 4, mapsTo: 'plan' }
    ])
  })
})

describe('每一问的结果', () => {
  it('reports failed with its reason, answered with text, and skipped when nobody asked', () => {
    const questions = fearGreedQuestionsOf({
      questionIds: ['previous', 'judgement', 'divergence', 'expectation', 'chip', 'plan'],
      answers: {
        previous: '情绪仍在极端恐惧。',
        judgement: '六路里三条同向。',
        divergence: '',
        expectation: '',
        chip: '方向：偏空｜置信度：中',
        plan: '建议：先不动。'
      },
      gaps: [{ questionId: 'judgement', reason: 'timeout' }]
    })
    expect(questions).toEqual([
      { id: 'previous', status: 'answered' },
      { id: 'judgement', status: 'failed', failureReason: 'timeout' },
      { id: 'divergence', status: 'skipped' },
      { id: 'expectation', status: 'skipped' },
      { id: 'chip', status: 'answered' },
      { id: 'plan', status: 'answered' }
    ])
  })
})

describe('重跑关系', () => {
  const run = { id: 'mi-ar-new', triggerKey: 'signal.fear-greed.fear-greed-index-move', snapshotId: 'mi-es-b' }

  it('marks a same-snapshot retry without snapshotChanged', () => {
    expect(fearGreedRerunOf({
      run: { ...run, retryOfRunId: 'mi-ar-old' },
      previousPublished: { id: 'mi-ar-old', snapshotId: 'mi-es-b' }
    })).toEqual({ runId: 'mi-ar-old', reason: 'retry', snapshotId: 'mi-es-b' })
  })

  it('marks a manual rerun on the same snapshot without snapshotChanged', () => {
    expect(fearGreedRerunOf({
      run: { ...run, triggerKey: 'manual.refresh' },
      previousPublished: { id: 'mi-ar-old', snapshotId: 'mi-es-b' }
    })).toEqual({ runId: 'mi-ar-old', reason: 'manual-rerun', snapshotId: 'mi-es-b' })
  })

  it('sets snapshotChanged when the rerun froze a new snapshot', () => {
    expect(fearGreedRerunOf({
      run: { ...run, triggerKey: 'manual.refresh' },
      previousPublished: { id: 'mi-ar-old', snapshotId: 'mi-es-a' }
    })).toEqual({ runId: 'mi-ar-old', reason: 'manual-rerun', snapshotId: 'mi-es-a', snapshotChanged: true })
    expect(fearGreedRerunOf({
      run: { ...run, retryOfRunId: 'mi-ar-old' },
      previousPublished: { id: 'mi-ar-old', snapshotId: 'mi-es-a' }
    })).toEqual({ runId: 'mi-ar-old', reason: 'retry', snapshotId: 'mi-es-a', snapshotChanged: true })
  })

  it('records nothing for a first run', () => {
    expect(fearGreedRerunOf({ run })).toBeUndefined()
  })
})

describe('一次工作的完整记录', () => {
  it('references the snapshot instead of copying readings, and carries all four groups', () => {
    const work = fearGreedWorkOf({
      run: { id: 'mi-ar-1', triggerKey: 'manual.refresh', snapshotId: 'mi-es-1', snapshotHash: 'hash-1' },
      dataDay: '2026-12-07',
      facts: [fact('fear-greed-index', 6)],
      caveats: [],
      questionIds: ['previous', 'chip'],
      answers: { previous: '情绪仍在极端恐惧。', chip: '方向：偏空｜置信度：中' },
      gaps: []
    })
    expect(work).toMatchObject({ snapshotId: 'mi-es-1', snapshotHash: 'hash-1', dataDay: '2026-12-07' })
    expect(work.legs).toHaveLength(6)
    expect(work.questions.map(question => question.id)).toEqual(['previous', 'chip'])
    expect(work.sections.map(section => section.key)).toEqual(['bandMove', 'evidence', 'verdict', 'watch'])
    // 只引用，不复制读数：记录里没有后面这些原始读数键。
    const serialized = JSON.stringify(work)
    expect(serialized).not.toContain('facts')
    expect(serialized).not.toContain('caveats')
  })

  it('derives the source day from the reading, never from the run day', () => {
    // 2026-12-09 真机：手动跑出来的 dataDay 是空的（读数触发块只有 signal.* 才写）。
    // 源日取读数自己的观察时刻；只有读不到时才退到快照 asOf——都不是「运行当天」。
    const fromReading = fearGreedWorkOf({
      run: { id: 'mi-ar-1', triggerKey: 'manual.refresh', snapshotId: 'mi-es-1', snapshotHash: 'hash-1' },
      facts: [{ metric: 'fear-greed-index', value: 6, observedAt: '2026-12-08T00:00:00.000Z' }],
      caveats: [], questionIds: ['previous'], answers: { previous: 'x' }, gaps: []
    })
    expect(fromReading.dataDay).toBe('2026-12-08')

    const fromSnapshot = fearGreedWorkOf({
      run: { id: 'mi-ar-2', triggerKey: 'manual.refresh', snapshotId: 'mi-es-2', snapshotHash: 'hash-2' },
      asOf: '2026-12-09T06:30:00.000Z',
      facts: [], caveats: [], questionIds: [], answers: {}, gaps: []
    })
    expect(fromSnapshot.dataDay).toBe('2026-12-09')
  })
})
