import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run'
import type { AnalysisSelfReviewContext, AnalysisSelfReviewInvokeText } from '@platform/ai/analysis-run/contracts/hooks'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { FearGreedLeg } from '../contracts/fearGreedWorkRecord'
import {
  applySelfReview,
  buildSelfReviewMessages,
  fearGreedSelfReview,
  parseSelfReview,
  runSelfReview
} from './selfReview'

const narrative = {
  previous: '情绪仍在极端恐惧，比上一份低 2 点。',
  judgement: '稳定币一天流出 7.8 亿美元，偏弱。',
  expectation: '仍按出清判断。',
  plan: '这份情绪对持仓的含义是先别追。'
}

const legs: readonly FearGreedLeg[] = [
  { leg: 'sentiment', state: 'available', direction: 'down', directionMetric: 'fear-greed-change-points', value: -2 },
  { leg: 'option-skew', state: 'unavailable', reasonCode: 'option-skew-unavailable', direction: null }
]

const run: AnalysisRun = {
  id: 'mi-ar-fear-greed',
  schemaVersion: 1,
  analysisKind: 'market',
  moduleId: 'fear-greed',
  eventGroupId: 'group-1',
  snapshotId: 'snapshot-1',
  snapshotHash: 'hash-1',
  analysisPhase: 'initial',
  triggerKey: 'signal.fear-greed.fear-greed-index-move',
  idempotencyKey: 'idem-1',
  status: 'running',
  attempt: 1,
  retryOfRunId: null,
  modelProviderId: null,
  modelId: null,
  policyVersion: 'v1',
  promptVersion: 'v1',
  skillVersion: 'v1',
  outputSchemaVersion: 3,
  jobRunId: null,
  traceId: null,
  failureCode: null,
  failureDetailCode: null,
  validationMode: null,
  queuedAt: '2026-01-01T00:00:00.000Z',
  startedAt: null,
  completedAt: null
}

const snapshot: EvidenceSnapshot = {
  id: 'snapshot-1',
  schemaVersion: 3,
  eventGroupId: 'group-1',
  asOf: '2026-01-01T00:00:00.000Z',
  dataCutoff: '2026-01-01T00:00:00.000Z',
  snapshotHash: 'hash-1',
  profileId: 'fear-greed',
  facts: [
    {
      factId: 'fear-greed-index',
      domain: 'sentiment',
      subject: 'market',
      metric: 'fear-greed-index',
      value: 29,
      unit: 'score',
      sourceId: 'alternative-fear-greed',
      sourceLabel: 'alternative-fear-greed',
      observedAt: '2026-01-01T00:00:00.000Z',
      asOf: '2026-01-01T00:00:00.000Z',
      freshness: 'fresh',
      comparability: 'comparable',
      evidenceRefId: null
    }
  ],
  missingDomains: [],
  caveats: [],
  evidenceRefs: [],
  sourceHealth: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  policyVersion: 'v1'
}

const context = (overrides: Partial<AnalysisSelfReviewContext> = {}): AnalysisSelfReviewContext => ({
  run,
  now: '2026-01-01T00:00:00.000Z',
  timeZone: 'UTC',
  snapshot,
  output: narrative,
  validated: narrative,
  ...overrides
})

describe('寅虎自审领域实现', () => {
  it('提示词只给四段与六路读数，要求模型只回自审 JSON', () => {
    const messages = buildSelfReviewMessages({ narrative, legs, language: 'zh-CN' })
    expect(messages).toHaveLength(1)
    const content = messages[0]!.content
    expect(content).toContain('六路读数')
    expect(content).toContain('sentiment: state=available')
    expect(content).toContain('option-skew: state=unavailable')
    expect(content).toContain('verdict')
    expect(content).toContain('previous')
    const english = buildSelfReviewMessages({ narrative, legs, language: 'en-US' })
    expect(english[0]!.content).toContain('six readings')
    // 六路读数的原值与正文都必须在提示词里，模型才有得对照。
    const withValue = buildSelfReviewMessages({
      narrative,
      legs: [
        { leg: 'stablecoin', state: 'available', direction: 'up', directionMetric: 'change-1d-usd', value: 790432584 },
        { leg: 'news', state: 'missing', direction: null }
      ],
      language: 'zh-CN'
    })[0]!.content
    expect(withValue).toContain('stablecoin: state=available, 符号=up')
    expect(withValue).toContain('原值=790432584')
    expect(withValue).toContain('news: state=missing')
    expect(withValue).toContain(narrative.judgement)
  })

  it('parseSelfReview 对不可解析/不认识的结论一律落 unresolved，不猜 pass', () => {
    expect(parseSelfReview('我看不出问题')).toMatchObject({ verdict: 'unresolved', issues: [] })
    expect(parseSelfReview('{"verdict":"什么"}').verdict).toBe('unresolved')
    // JSON 包在文字里也要认出来，且条目不丢。
    expect(parseSelfReview('审过：{"verdict":"fixed","issues":[{"where":"previous","what":"数字错","corrected":"改成 6 分"}]}'))
      .toEqual({ verdict: 'fixed', issues: [{ where: 'previous', what: '数字错', corrected: '改成 6 分' }] })
  })

  it('applySelfReview 三种结局都不拦发布：pass 原样 / fixed 替换 / unresolved 照发带注', () => {
    const passed = applySelfReview(narrative, { verdict: 'pass', issues: [] })
    expect(passed.record).toEqual({ verdict: 'pass', issueCount: 0, correctedCount: 0 })
    expect(passed.narrative).toEqual(narrative)
    const fixed = applySelfReview(narrative, {
      verdict: 'fixed',
      issues: [{ where: 'judgement', what: '符号说反了', corrected: '稳定币一天 +7.9 亿美元，是净流入。' }]
    })
    expect(fixed.record).toMatchObject({ verdict: 'fixed', issueCount: 1, correctedCount: 1 })
    expect(fixed.narrative.judgement).toBe('稳定币一天 +7.9 亿美元，是净流入。')
    expect(fixed.narrative.previous).toBe(narrative.previous)
    const unresolved = applySelfReview(narrative, {
      verdict: 'unresolved',
      issues: [{ where: 'judgement', what: '读数对不上' }],
      notes: '读数本身冲突'
    })
    expect(unresolved.record).toMatchObject({ verdict: 'unresolved', issueCount: 1, correctedCount: 0 })
    expect(unresolved.narrative.expectation).toContain('仍按出清判断。')
    expect(unresolved.narrative.expectation).toContain('未通过自检：读数本身冲突')
  })

  it('声称 fixed 却一条改后正文都没给 → unresolved，绝不静默当 pass', () => {
    const result = applySelfReview(narrative, { verdict: 'fixed', issues: [{ where: 'judgement', what: '有问题' }] })
    expect(result.record.verdict).toBe('unresolved')
    expect(result.narrative.expectation).toContain('未通过自检：')
  })

  it('runSelfReview 没有调用面返回 undefined；调用失败落 unresolved 且正文仍可发布', async () => {
    await expect(runSelfReview({ taskId: 'mi-ar-1', narrative, legs: [], language: 'zh-CN' })).resolves.toBeUndefined()
    const failed = await runSelfReview({
      taskId: 'mi-ar-1', narrative, legs: [], language: 'zh-CN',
      invokeText: vi.fn(async () => ({ ok: false as const, errorCode: 'timeout' }))
    })
    expect(failed?.record.verdict).toBe('unresolved')
    expect(failed?.narrative.expectation).toContain('未通过自检：自审没有完成（timeout）')
  })

  it('没有模型调用面时槽位返回 undefined（不阻断发布，也不假装自审过）', async () => {
    await expect(fearGreedSelfReview(context())).resolves.toBeUndefined()
  })

  it('有调用面时跑六路自审并返回 fixed 与改后正文', async () => {
    const invokeText = vi.fn<AnalysisSelfReviewInvokeText>(async () => ({
      ok: true as const,
      text: '{"verdict":"fixed","issues":[{"where":"judgement","what":"符号说反了","corrected":"稳定币一天 +7.9 亿美元，是净流入。"}]}'
    }))
    const outcome = await fearGreedSelfReview(context({ invokeText }))
    expect(outcome).toMatchObject({ verdict: 'fixed' })
    expect((outcome?.output as typeof narrative).judgement).toBe('稳定币一天 +7.9 亿美元，是净流入。')
    expect(invokeText).toHaveBeenCalledTimes(1)
    const request = invokeText.mock.calls[0]![0]
    expect(request.taskId).toBe('mi-ar-fear-greed')
    expect(request.messages[0]!.content).toContain('sentiment: state=available')
  })

  it('调用失败/回答不可解析时落 unresolved 且仍给可发布正文', async () => {
    const failing: AnalysisSelfReviewInvokeText = async () => ({ ok: false as const, errorCode: 'timeout' })
    const failed = await fearGreedSelfReview(context({ invokeText: failing }))
    expect(failed).toMatchObject({ verdict: 'unresolved' })
    expect(String((failed?.output as typeof narrative | undefined)?.expectation)).toContain('未通过自检：自审没有完成（timeout）')

    const garbage: AnalysisSelfReviewInvokeText = async () => ({ ok: true as const, text: '我看不出问题' })
    const unresolved = await fearGreedSelfReview(context({ invokeText: garbage }))
    expect(unresolved).toMatchObject({ verdict: 'unresolved' })
  })

  it('没有四段正文时不自审（不猜输出形状）', async () => {
    const invokeText = vi.fn<AnalysisSelfReviewInvokeText>()
    await expect(fearGreedSelfReview(context({
      invokeText,
      output: { completely: 'different-shape' },
      validated: undefined
    }))).resolves.toBeUndefined()
    expect(invokeText).not.toHaveBeenCalled()
  })
})
