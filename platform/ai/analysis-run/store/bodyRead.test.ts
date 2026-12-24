import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { AnalysisSummary } from '@platform/ai/analysis-run/contracts/analysisOutput'
import { analysisBodyOf, analysisTriggerReasonOf } from './bodyRead'

/**
 * 「这次分析写了什么、为什么跑」的读口（Chief 2026-12-12）。
 *
 * 真机那次的毛病：分析正文 2528 字符在库里，殿的详情一个字没读；触发键也没翻成人话。
 * 三条判据：段落按读者顺序且空段跳过、没有摘要返回 `undefined`（不造句子）、
 * 翻不出人话时**不印内部 id**。
 */
const summary = (conclusion: Partial<AnalysisSummary['conclusion']> = {}): AnalysisSummary => ({
  id: 'mi-as-1', version: 1, conclusion: {
    direction: 'range', summary: '资金面平静。', change: '稳定币 1 日 −1.9 亿。',
    causalChain: '两条腿都没过噪音带。', conditions: ['7 日净流转正'], macro: null,
    evidenceStrength: null, dataGaps: [], ...conclusion
  }
} as unknown as AnalysisSummary)

const run = (triggerKey: string): AnalysisRun => ({ id: 'mi-ar-1', triggerKey } as unknown as AnalysisRun)

const reader = (options: Readonly<{ summary?: AnalysisSummary; run?: AnalysisRun }> = {}) => ({
  getSummaryForRun: () => options.summary,
  getRun: () => options.run
})

describe('分析正文读口', () => {
  it('按读者顺序给段落：变化 → 因果 → 条件 → 结论', () => {
    const body = analysisBodyOf(reader({ summary: summary(), run: run('signal.capital.stablecoin-daily-arrival') }), 'mi-ar-1')
    expect(body?.paragraphs).toEqual(['稳定币 1 日 −1.9 亿。', '两条腿都没过噪音带。', '7 日净流转正', '资金面平静。'])
  })

  it('空段跳过，不拼空字符串', () => {
    const body = analysisBodyOf(reader({
      summary: summary({ change: '  ', causalChain: '', conditions: [] }),
      run: run('signal.capital.stablecoin-daily-arrival')
    }), 'mi-ar-1')
    expect(body?.paragraphs).toEqual(['资金面平静。'])
  })

  it('多轮问答那几档：四段从 sessionNarrative 按读者顺序取（不丢判断与操作建议）', () => {
    const body = analysisBodyOf(reader({
      summary: summary({
        change: '两段副本里的变化',
        causalChain: '两段副本里的因果'
      }) as AnalysisSummary,
      run: run('signal.capital.stablecoin-daily-arrival')
    }), 'mi-ar-1')
    // 上面没给 sessionNarrative → 走结构化顺序（这条用例守的是「没有就退回」，见下一条正例）。
    expect(body?.paragraphs).toEqual(['两段副本里的变化', '两段副本里的因果', '7 日净流转正', '资金面平静。'])
  })

  it('有 sessionNarrative 时读四段，顺序结论 → 论据 → 判断 → 操作建议', () => {
    const withNarrative = {
      ...summary(),
      sessionNarrative: { previous: '钱在流出。', judgement: '两条腿同向。', expectation: '继续看 7 日。', plan: '先不动。' }
    } as unknown as AnalysisSummary
    const body = analysisBodyOf(reader({ summary: withNarrative, run: run('signal.capital.stablecoin-daily-arrival') }), 'mi-ar-1')
    expect(body?.paragraphs).toEqual(['钱在流出。', '两条腿同向。', '继续看 7 日。', '先不动。'])
  })

  it('单段档：sessionNarrative 只有 report 时正文就是这一段，不落回 conclusion 的三份副本', () => {
    const withReport = {
      ...summary({ change: '副本一', causalChain: '副本二', summary: '副本三' }),
      sessionNarrative: { report: 'BTC/ETH 都是新多，别追多；有单的降杠杆。', kind: 'positioning' }
    } as unknown as AnalysisSummary
    const body = analysisBodyOf(reader({ summary: withReport, run: run('signal.open-interest.liq-band-near') }), 'mi-ar-1')
    expect(body?.paragraphs).toEqual(['BTC/ETH 都是新多，别追多；有单的降杠杆。'])
    expect(body?.triggerReason).toBe('临近强平带')
  })

  it('没有摘要 → undefined（不造一段「暂无」）', () => {
    expect(analysisBodyOf(reader({ run: run('signal.capital.stablecoin-daily-arrival') }), 'mi-ar-1')).toBeUndefined()
  })

  it('触发原因翻成人话：稳定币日频数据到货，不印内部 id', () => {
    const body = analysisBodyOf(reader({ summary: summary(), run: run('signal.capital.stablecoin-daily-arrival') }), 'mi-ar-1')
    expect(body?.triggerReason).toBe('稳定币日频数据到货')
    expect(body?.triggerReason).not.toContain('signal.')
  })

  it('规则名没登记时按模块给一句；模块也认不出就给中性说法，都不印 id', () => {
    expect(analysisTriggerReasonOf({ triggerKey: 'signal.capital.some-new-rule' })).toBe('资金面规则触发')
    expect(analysisTriggerReasonOf({ triggerKey: 'signal.unregistered.some-rule' })).toBe('规则触发')
    expect(analysisTriggerReasonOf({ triggerKey: 'signal.unregistered.some-rule' })).not.toContain('signal.')
    // 原因码只认「跑了」那两档，别的（如额度拒绝）不翻成「跑了」。
    expect(analysisTriggerReasonOf({ triggerKey: '', reasonCode: 'signal-medium-triggered' })).toBe('规则触发')
    expect(analysisTriggerReasonOf({ triggerKey: '', reasonCode: 'hour-budget-exhausted' })).toBe('规则触发')
  })

  it('英文档同样不印 id', () => {
    const reason = analysisTriggerReasonOf({ triggerKey: 'signal.capital.stablecoin-daily-arrival', language: 'en-US' })
    expect(reason).toBe('Stablecoin data day arrived')
    expect(analysisTriggerReasonOf({ triggerKey: 'signal.nope.x', language: 'en-US' })).toBe('Rule fired')
  })
})
