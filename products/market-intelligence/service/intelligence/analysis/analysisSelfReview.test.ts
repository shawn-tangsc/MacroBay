import { describe, expect, it, vi } from 'vitest'

import { applySelfReview, buildSelfReviewMessages, parseSelfReview, runSelfReview } from './analysisSelfReview'

/**
 * 自审（用户 2026-12-09）：**不是校验门**。三种结局里没有一种是「不发布」：
 * `pass` 原样、`fixed` 用改后句子、`unresolved` 照发并带一句「未通过自检」。
 */
const narrative = {
  previous: '情绪仍在极端恐惧，比上一份低 2 点。',
  judgement: '稳定币一天流出 7.8 亿美元，偏弱。',
  expectation: '仍按出清判断。',
  plan: '这份情绪对持仓的含义是先别追。'
}

describe('自审结果 → 正文（三种结局都不拦发布）', () => {
  it('pass: publishes the text unchanged', () => {
    const result = applySelfReview(narrative, { verdict: 'pass', issues: [] })
    expect(result.narrative).toEqual(narrative)
    expect(result.record).toEqual({ verdict: 'pass', issueCount: 0, correctedCount: 0 })
  })

  it('fixed: replaces the named section with the corrected text, and counts it', () => {
    const corrected = '稳定币一天 +7.9 亿美元，是净流入。'
    const result = applySelfReview(narrative, {
      verdict: 'fixed',
      issues: [{ where: 'judgement', what: '符号说反了', corrected }]
    })
    expect(result.narrative.judgement).toBe(corrected)
    expect(result.narrative.previous).toBe(narrative.previous)
    expect(result.record).toMatchObject({ verdict: 'fixed', issueCount: 1, correctedCount: 1 })
  })

  it('unresolved: still publishes, with the self-check sentence appended to the verdict section', () => {
    const result = applySelfReview(narrative, {
      verdict: 'unresolved',
      issues: [{ where: 'judgement', what: '读数本身对不上' }],
      notes: '稳定币读数与正文冲突，无法判断哪个对'
    })
    expect(result.record).toMatchObject({ verdict: 'unresolved', issueCount: 1, correctedCount: 0 })
    // 关键：正文仍在（不是空、不是失败），且带一句「未通过自检」。
    expect(result.narrative.expectation).toContain('仍按出清判断。')
    expect(result.narrative.expectation).toContain('未通过自检：稳定币读数与正文冲突')
  })

  it('claims fixed but carries no correction → unresolved, never a silent pass', () => {
    const result = applySelfReview(narrative, { verdict: 'fixed', issues: [{ where: 'judgement', what: '有问题' }] })
    expect(result.record.verdict).toBe('unresolved')
    expect(result.narrative.expectation).toContain('未通过自检：')
  })
})

describe('解析', () => {
  it('reads the JSON object even when wrapped in prose', () => {
    const parsed = parseSelfReview('审过了。{"verdict":"fixed","issues":[{"where":"previous","what":"数字错","corrected":"改成 6 分"}]}')
    expect(parsed.verdict).toBe('fixed')
    expect(parsed.issues).toEqual([{ where: 'previous', what: '数字错', corrected: '改成 6 分' }])
  })

  it('garbage answer becomes unresolved with a reason, not a pass', () => {
    expect(parseSelfReview('我看不出问题')).toMatchObject({ verdict: 'unresolved', issues: [] })
    expect(parseSelfReview('{"verdict":"什么"}').verdict).toBe('unresolved')
  })
})

describe('跑一次自审', () => {
  it('returns undefined when there is no text invocation surface (nothing to review with)', async () => {
    await expect(runSelfReview({ taskId: 'mi-ar-1', narrative, legs: [], language: 'zh-CN' })).resolves.toBeUndefined()
  })

  it('turns a failed call into unresolved and keeps the text publishable', async () => {
    const result = await runSelfReview({
      taskId: 'mi-ar-1', narrative, legs: [], language: 'zh-CN',
      invokeText: vi.fn(async () => ({ ok: false as const, errorCode: 'timeout' }))
    })
    expect(result?.record.verdict).toBe('unresolved')
    expect(result?.narrative.expectation).toContain('自审没有完成（timeout）')
  })

  it('puts the six readings in front of the model so the audit has facts to check against', () => {
    const messages = buildSelfReviewMessages({
      narrative,
      legs: [
        { leg: 'stablecoin', state: 'available', direction: 'up', directionMetric: 'change-1d-usd', value: 790432584 },
        { leg: 'news', state: 'missing', direction: null }
      ],
      language: 'zh-CN'
    })
    const text = messages.map(message => message.content).join('\n')
    expect(text).toContain('stablecoin: state=available, 符号=up')
    expect(text).toContain('原值=790432584')
    expect(text).toContain('news: state=missing')
    expect(text).toContain(narrative.judgement)
  })
})
