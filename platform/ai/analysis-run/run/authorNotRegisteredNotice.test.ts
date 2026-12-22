import { describe, expect, it } from 'vitest'

import { buildAnalysisFailureRequest, classifyAnalysisFailure } from './failureNotice'
import { manualAnalysisFailureReasonCopy } from './manualFailureNotifier'
import { analysisFailureSentenceOf } from './runFailureDisplay'
import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'

const failure = {
  kind: 'automatic' as const,
  runId: 'run-1',
  eventGroupId: 'group-1',
  triggerKey: 'manual.refresh',
  failureCode: ANALYSIS_ERROR_CODES.authorNotRegistered,
  failureDetailCode: 'author-not-registered',
  occurredAt: '2026-12-22T00:00:00.000Z'
}

const bindings = {
  eventTypeId: 'market-intelligence.analysis.failed',
  producerId: 'market-intelligence.run',
  productId: 'market-intelligence',
  timelinePageId: 'intelligence',
  actionKeys: {
    retry: 'notification.action.market-intelligence.retry-analysis',
    timeline: 'notification.action.market-intelligence.view-timeline',
    checkModel: 'notification.action.market-intelligence.check-model',
    checkModelSettings: 'notification.action.market-intelligence.check-model-settings'
  }
}

describe('author-not-registered failure copy', () => {
  it('is its own failure class, not a model or provider error', () => {
    expect(classifyAnalysisFailure(failure)).toBe('author-not-registered')
  })

  it('tells the reader the analysis author is not registered in the automatic notice', () => {
    const request = buildAnalysisFailureRequest(failure, bindings)
    expect(request.rendered?.['zh-CN']).toMatchObject({
      body: expect.stringContaining('作者还没有登记')
    })
    expect(request.rendered?.['en-US']).toMatchObject({
      body: expect.stringContaining('author for this analysis is not registered')
    })
  })

  it('uses the same distinguishable reason in manual failure notices and work-log sentences', () => {
    expect(manualAnalysisFailureReasonCopy(failure)['zh-CN']).toContain('作者还没有登记')
    expect(manualAnalysisFailureReasonCopy(failure)['en-US']).toContain('author')
    expect(analysisFailureSentenceOf(failure.failureCode, failure.failureDetailCode)).toContain('作者还没有登记')
  })
})
