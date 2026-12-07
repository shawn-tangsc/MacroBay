import { describe, expect, it } from 'vitest'

import { classifyFreezeFailure, signalTriggerRetryPolicy } from './analysisFreezeReasonCodes'

describe('冻结失败分临时与永久（收口 A）', () => {
  it('读确定性失败为永久：这类再排一万次还是同样的失败', () => {
    for (const message of [
      'analysis-missing-evidence:news-trigger-evidence-missing:verdict-missing',
      'analysis-missing-evidence:news-trigger-evidence-missing:item-missing',
      'analysis-missing-evidence:news-trigger-evidence-missing:excerpt-unsafe'
    ]) {
      expect(classifyFreezeFailure(message), message).toBe('permanent')
    }
  })

  it('「这条在 asOf 时还不可见」读成临时：那是时刻问题，换一次更晚的运行就能读到', () => {
    // 2026-12-07 那两条 `permanent` 的成因：冻结用了一个早于新闻出现的时刻。这类失败属于**时刻**，
    // 不是数据坏掉——它被写成永久，就等于把「下次用对时刻就能成」判成了「永远别试」。
    // 与外层的 `analysis-missing-evidence` 共存时必须以这条为准，所以判据要排在它前面。
    expect(classifyFreezeFailure(
      'analysis-missing-evidence:news-trigger-evidence-missing:triggered-item-not-yet-visible'
    )).toBe('transient')
  })

  it('读作业层的中断为临时：下一拍再排有机会成', () => {
    for (const message of ['job-killed', 'timeout', 'runtime unavailable', 'upstream aborted']) {
      expect(classifyFreezeFailure(message), message).toBe('transient')
    }
  })

  it('读不出的原因按永久：宁可不再试，也不制造无限循环', () => {
    expect(classifyFreezeFailure('something odd happened')).toBe('permanent')
  })

  it('可重试集合只收临时那几种，永久码与历史混因码都不进', () => {
    const retryable = signalTriggerRetryPolicy.reasonCodes as readonly string[]
    expect(retryable).toContain('signal-freeze-job-failed-transient')
    expect(retryable).not.toContain('signal-freeze-job-failed-permanent')
    expect(retryable).not.toContain('signal-freeze-job-failed')
  })
})
