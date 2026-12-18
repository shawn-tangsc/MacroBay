import { describe, expect, it } from 'vitest'

import type { SignalAnalysisBadge } from '@capabilities/shared-contracts'
import { isSignalAnalysisBadge } from '@capabilities/shared-contracts'

import type { SignalAnalysisStateView } from '../service/intelligence/analysis/signalAnalysisState'
import { SIGNAL_ANALYSIS_UNRECORDED_REASON, toSignalAnalysisBadge } from './signalAnalysisBadge'

/**
 * 四态逐值：每一个旧分支钉一条，映射改动就会红。
 * 断言的是**整个徽章对象**（状态 + 原因 + 域），不是只断言状态。
 */
const view = (patch: Partial<SignalAnalysisStateView>): SignalAnalysisStateView => ({
  analysisOffByReader: false,
  analysisState: 'not-triggered',
  ...patch
})

describe('toSignalAnalysisBadge：判别式联合与旧模型分支逐值相等', () => {
  it('没有那一行 → not-analysed（还没有结果可看，不需要读者动作）', () => {
    expect(toSignalAnalysisBadge(undefined)).toEqual({ state: 'not-analysed' })
  })

  it('读者自己关掉 → unknown + off-by-reader，不混进 read-failed', () => {
    expect(toSignalAnalysisBadge(view({ analysisOffByReader: true, analysisState: 'published' })))
      .toEqual({ state: 'unknown', reason: 'off-by-reader' })
  })

  it('还没轮到 / 已排队 → not-analysed', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'not-triggered' }))).toEqual({ state: 'not-analysed' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'queued' }))).toEqual({ state: 'not-analysed' })
  })

  it('published → analysed', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'published' }))).toEqual({ state: 'analysed' })
  })

  it('skipped / failed / stopped 各归自己的码表域，原因码原样带出', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'skipped', analysisReason: 'signal-low-severity' })))
      .toEqual({ state: 'read-failed', reason: 'signal-low-severity', reasonDomain: 'decision-ledger' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'failed', analysisReason: 'analysis-timeout' })))
      .toEqual({ state: 'read-failed', reason: 'analysis-timeout', reasonDomain: 'analysis-run' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'stopped', analysisReason: 'run-expired' })))
      .toEqual({ state: 'read-failed', reason: 'run-expired', reasonDomain: 'analysis-stop' })
  })

  it('没有原因码也不编：给哨兵值，不拿阶段名冒充码', () => {
    expect(toSignalAnalysisBadge(view({ analysisState: 'failed' })))
      .toEqual({ state: 'read-failed', reason: SIGNAL_ANALYSIS_UNRECORDED_REASON, reasonDomain: 'analysis-run' })
    expect(toSignalAnalysisBadge(view({ analysisState: 'stopped' })))
      .toEqual({ state: 'read-failed', reason: SIGNAL_ANALYSIS_UNRECORDED_REASON, reasonDomain: 'analysis-stop' })
    expect(SIGNAL_ANALYSIS_UNRECORDED_REASON).toBe('unrecorded')
  })
})

describe('isSignalAnalysisBadge：形状守卫与联合一致', () => {
  it('允许四态各自的合法形状', () => {
    const legal: readonly SignalAnalysisBadge[] = [
      { state: 'analysed' },
      { state: 'not-analysed' },
      { state: 'read-failed', reason: 'signal-low-severity', reasonDomain: 'decision-ledger' },
      { state: 'unknown', reason: 'off-by-reader' }
    ]
    for (const badge of legal) expect(isSignalAnalysisBadge(badge)).toBe(true)
  })

  it('read-failed 缺域、unknown 带别的理由，一律判不是', () => {
    expect(isSignalAnalysisBadge({ state: 'read-failed', reason: 'x' })).toBe(false)
    expect(isSignalAnalysisBadge({ state: 'unknown' })).toBe(false)
    expect(isSignalAnalysisBadge({ state: 'unknown', reason: 'not-triggered' })).toBe(false)
    expect(isSignalAnalysisBadge({ state: 'read-failed', reason: '', reasonDomain: 'analysis-run' })).toBe(false)
  })

  it('反向类型层断言：read-failed 不给 reasonDomain 编译不过', () => {
    // @ts-expect-error `read-failed` 是判别式联合的一支，必须有 reasonDomain。
    const broken: SignalAnalysisBadge = { state: 'read-failed', reason: 'analysis-timeout' }
    expect(isSignalAnalysisBadge(broken)).toBe(false)
  })
})
