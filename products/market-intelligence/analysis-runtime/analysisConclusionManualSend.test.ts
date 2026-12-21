import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import type { AnalysisRun, AnalysisSummary } from '@capabilities/briefing/browser'
import { createAnalysisConclusionManualSend } from '@capabilities/briefing'

/**
 * 「发送到频道」：读者点名发那一条。这里钉住三件事——
 * **与自动推送同一个构造器**、**去重键带点击时刻（所以不占真实键）**、**被拒的原因原样交回**。
 */

const asOf = '2026-11-08T03:00:00.000Z'
const clickAt = '2026-11-08T12:44:00.000Z'

const run = (overrides: Partial<AnalysisRun> = {}): AnalysisRun => ({
  id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snapshot-hash',
  analysisPhase: 'initial', triggerKey: 'signal.open-interest.oi-liquidation-proxy', idempotencyKey: 'key',
  status: 'succeeded', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null, validationMode: null,
  policyVersion: 'policy', promptVersion: 'market-analysis-v1', skillVersion: 'market-analysis-v1',
  outputSchemaVersion: 2, jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null,
  queuedAt: asOf, startedAt: asOf, completedAt: asOf,
  ...overrides
})

const summary = (overrides: Partial<AnalysisSummary> = {}): AnalysisSummary => ({
  id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
  conclusion: {
    direction: 'bearish',
    summary: '多头被清，价格跌到位后买盘回来了。',
    change: 'no change',
    causalChain: 'chain',
    conditions: [],
    macro: null,
    evidenceStrength: null,
    dataGaps: []
  },
  knownFacts: [],
  transmissionHypotheses: [],
  marketReaction: [],
  supportingEvidence: [],
  counterEvidence: [],
  scenarios: [],
  directions: [],
  nextCatalysts: [],
  dataCaveats: [],
  evidenceRefs: ['ev-1', 'ev-2'],
  createdAt: asOf,
  ...overrides
})

const accepted: NotificationSubmitOutcome = { kind: 'accepted', recordId: 'n-1', levels: ['center', 'channel'], suppressedLevels: [] }

function harness(options: Readonly<{ run?: AnalysisRun; summary?: AnalysisSummary; outcome?: NotificationSubmitOutcome }> = {}) {
  const outcome = options.outcome ?? accepted
  const submit = vi.fn(async (_request: NotificationSubmitRequest) => outcome)
  const send = createAnalysisConclusionManualSend({
    repository: {
      getRun: () => ('run' in options ? options.run : run()),
      getSummaryForRun: () => ('summary' in options ? options.summary : summary()),
      getSnapshot: () => ({ asOf })
    },
    submit,
    now: () => clickAt,
    sourceAgentIdOfRun: () => undefined
  })
  return { send, submit }
}

describe('sending one conclusion to the channel', () => {
  it('submits the same event the automatic push uses, without narrowing', async () => {
    const { send, submit } = harness()
    await expect(send({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ kind: 'accepted', recordId: 'n-1', levels: ['center', 'channel'] })
    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]![0] as Record<string, unknown>
    expect(request.eventTypeId).toBe('market-intelligence.analysis.conclusion')
    // 读者点名要发：不收窄，手机那一档照排。
    expect(request.narrowedDisruptionLevels).toBeUndefined()
    // 正文与自动推送同一条规则：一句结论；方向不进正文（用户 2026-12-13）。
    expect((request.rendered as Record<string, { body: string }>)['zh-CN']!.body).toBe('多头被清，价格跌到位后买盘回来了。')
  })

  it('titles the push with the conclusion\'s own source, never with "reader re-run"', async () => {
    // 读者点的是「把这份东西发出去」，不是「这条分析因为我才跑了」：标题必须写这条运行自己的来源。
    const cases: readonly (readonly [Partial<AnalysisRun>, string, string])[] = [
      [{ triggerKey: 'schedule.us.open' }, '🐔 酉鸡 · 开盘钟楼', '🐔 Rooster · Session open'],
      [{ triggerKey: 'signal.market-state.range-break', moduleId: 'market-state' }, '🐭 子鼠 · 行情观察台', '🐭 Rat · Market state'],
      // 历史行没有 moduleId：认不出就是「来源未知」，不拿「读者重跑」顶上。
      [{ triggerKey: 'signal.market-state.range-break', moduleId: null }, '来源未知', 'Unknown source']
    ]
    for (const [overrides, zh, en] of cases) {
      const { send, submit } = harness({ run: run(overrides) })
      await send({ analysisRunId: 'mi-ar-1' })
      const rendered = (submit.mock.calls[0]![0] as NotificationSubmitRequest).rendered!
      expect(rendered['zh-CN']?.title, zh).toBe(zh)
      expect(rendered['en-US']?.title, en).toBe(en)
      expect(rendered['zh-CN']?.title).not.toBe('读者重跑')
    }
  })

  it('hands every per-channel result back to the reader, not just the aggregate state', async () => {
    // 多通道：一条消息发到所有通道，每条各记一份结果；界面上的「几条收到」数的是这些行。
    const outcome: NotificationSubmitOutcome = {
      kind: 'accepted', recordId: 'n-1', levels: ['center', 'channel'], suppressedLevels: [],
      delivery: { push: { state: 'failed', at: clickAt, channels: [
        { channelId: 'c-1', channelName: 'Telegram', state: 'sent-accepted', at: clickAt },
        { channelId: 'c-2', channelName: '飞书', state: 'failed', reason: 'channel-rejected', at: clickAt }
      ] } }
    }
    const { send } = harness({ outcome })
    const receipt = await send({ analysisRunId: 'mi-ar-1' })
    expect(receipt).toEqual({
      kind: 'accepted', recordId: 'n-1', levels: ['center', 'channel'],
      delivery: {
        pushState: 'failed',
        channels: [
          { channelName: 'Telegram', state: 'sent-accepted' },
          { channelName: '飞书', state: 'failed', reason: 'channel-rejected' }
        ]
      }
    })
  })

  it('hands the suppressed surfaces back too, so "not attempted" is never read as "did not arrive"', async () => {
    const outcome: NotificationSubmitOutcome = {
      kind: 'accepted', recordId: 'n-1', levels: ['center'], suppressedLevels: [{ level: 'push', reason: 'quiet-hours' }]
    }
    const { send } = harness({ outcome })
    await expect(send({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({
      kind: 'accepted', recordId: 'n-1', levels: ['center'],
      delivery: { suppressed: [{ level: 'push', reason: 'quiet-hours' }] }
    })
  })

  it('makes a new dedupe key from the click time, so the real key is never occupied', async () => {
    const { send, submit } = harness()
    await send({ analysisRunId: 'mi-ar-1' })
    // 模板拼出来就是 analysis:{桶}:{截止}:{点击}——第二个分量带点击时刻，所以每次点击都是新键。
    expect(submit.mock.calls[0]![0].dedupeVars).toEqual({
      builder: 'template',
      vars: { triggerKey: 'manual:mi-eg-1', cutoff: `${asOf}:${clickAt}` }
    })
  })

  it('hands a rejection back by its platform reason — the daily cap is not a generic failure', async () => {
    const { send } = harness({
      outcome: { kind: 'rejected', reason: 'daily-limit-reached', message: 'limit' } as unknown as NotificationSubmitOutcome
    })
    await expect(send({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ kind: 'rejected', reason: 'daily-limit-reached' })
  })

  it('says which thing is missing instead of submitting half a notice', async () => {
    const noRun = harness({ run: undefined })
    await expect(noRun.send({ analysisRunId: 'mi-ar-404' })).resolves.toEqual({ kind: 'rejected', reason: 'run-missing' })
    expect(noRun.submit).not.toHaveBeenCalled()

    const noConclusion = harness({ summary: summary({ conclusion: undefined }) })
    await expect(noConclusion.send({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ kind: 'rejected', reason: 'conclusion-missing' })
    expect(noConclusion.submit).not.toHaveBeenCalled()
  })

  it('never claims a send when the submit entry is not wired', async () => {
    const send = createAnalysisConclusionManualSend({ repository: { getRun: () => run(), getSummaryForRun: () => summary() }, now: () => clickAt, sourceAgentIdOfRun: () => undefined })
    await expect(send({ analysisRunId: 'mi-ar-1' })).resolves.toEqual({ kind: 'rejected', reason: 'submit-unavailable' })
  })
})
