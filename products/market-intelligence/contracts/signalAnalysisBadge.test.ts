import { describe, expect, it } from 'vitest'

import type { SignalAnalysisStateView } from '../service/intelligence/analysis/signalAnalysisState'
import { toSignalAnalysisBadge } from './signalAnalysisBadge'

/**
 * 四态逐值：每一个旧分支都钉一条，映射改动就会红。
 * 断言的是**整个徽章对象**（状态 + 原因码），不是只断言状态。
 */
const view = (patch: Partial<SignalAnalysisStateView>): SignalAnalysisStateView => ({
  analysisOffByReader: false,
  analysisState: 'not-triggered',
  ...patch
})

describe('toSignalAnalysisBadge：四态与旧模型分支逐值相等', () => {
  it('没有那一行 → unknown，不带原因', () => {
    expect(toSignalAnalysisBadge(undefined)).toEqual({ state: 'unknown' })
  })

  it('读者自己关掉 → not-analysed，原因是读者关的（不是系统没跑）', () => {
    expect(toSignalAnalysisBadge(view({ analysisOffByReader: true, analysisState: 'published' })))
      .toEqual({ state: 'not-analysed', reason: 'analysis-off-by-reader' })
  })

  it('还没轮到 / 已排队 → not-analysed，原因码就是阶段本身', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'not-triggered' })))
      .toEqual({ state: 'not-analysed', reason: 'not-triggered' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'queued' })))
      .toEqual({ state: 'not-analysed', reason: 'queued' })
  })

  it('published → analysed，不带原因', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'published' }))).toEqual({ state: 'analysed' })
  })

  it('skipped / failed / stopped → read-failed，账本原因与运行原因原样带出', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'skipped', analysisReason: 'signal-low-severity' })))
      .toEqual({ state: 'read-failed', reason: 'signal-low-severity' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'failed', analysisReason: 'analysis-timeout' })))
      .toEqual({ state: 'read-failed', reason: 'analysis-timeout' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'stopped', analysisReason: 'run-superseded' })))
      .toEqual({ state: 'read-failed', reason: 'run-superseded' })
  })

  it('原因缺失也不编：退回阶段码，不写空串', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'failed' })))
      .toEqual({ state: 'read-failed', reason: 'failed' })
  })
})
