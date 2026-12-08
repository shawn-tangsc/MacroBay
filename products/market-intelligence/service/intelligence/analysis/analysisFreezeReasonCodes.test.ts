import { describe, expect, it } from 'vitest'

import {
  classifyFreezeFailure,
  classifyFreezeFailureDetailed,
  freezeFailureReasonCodeOf,
  signalTriggerRetryPolicy
} from './analysisFreezeReasonCodes'

/**
 * 冻结失败分临时与永久（收口 A；2026-12-09 纠偏）。
 *
 * 纠偏的起因：真库 16:02:21 那条 `signal-freeze-job-failed-permanent` 挂着一条强度 4 的新闻，
 * 理由是 `analysis-missing-evidence:…:verdict-missing`——那是**判定还没落地**，下一拍就可能好，
 * 却被说成「永远不分析」。旧实现的毛病有两个：一张永久正则把这类原因一起吞了；认不出的原因
 * **默认判永久**。
 *
 * 现在的判据：
 * - 永久只留**结构性**的三条：条目不在、摘录被判不可用、输入本身非法；
 * - 其余（含认不出的）一律**临时**——一次失败不等于这条故事的证据结构性缺失。
 */
describe('冻结失败分类', () => {
  it('临时：判定还没落地、摘录这一刻还看不见、超时、被杀、运行时不可用', () => {
    for (const message of [
      // 线上那条：强度 4 的新闻被这条原因判成 permanent。
      'analysis-missing-evidence:news-trigger-evidence-missing:verdict-missing',
      'analysis-missing-evidence:news-trigger-evidence-missing:excerpt-missing',
      'analysis-missing-evidence:news-trigger-evidence-missing:triggered-item-not-yet-visible',
      'job-killed',
      'timeout',
      'runtime unavailable',
      'upstream aborted'
    ]) {
      expect(classifyFreezeFailure(message), message).toBe('transient')
    }
  })

  it('临时：认不出的原因也判临时（旧实现默认永久，正是这次的病根）', () => {
    expect(classifyFreezeFailure('something odd happened')).toBe('transient')
    expect(classifyFreezeFailureDetailed('something odd happened')).toMatchObject({ kind: 'transient', condition: 'unclassified-transient' })
  })

  it('永久只留结构性三条，并说得出是哪一条（反向用例：别一刀切全临时）', () => {
    expect(classifyFreezeFailureDetailed('analysis-missing-evidence:…:item-missing'))
      .toEqual({ kind: 'permanent', condition: 'evidence-item-missing' })
    expect(classifyFreezeFailureDetailed('analysis-missing-evidence:…:excerpt-unsafe'))
      .toEqual({ kind: 'permanent', condition: 'evidence-excerpt-unsafe' })
    expect(classifyFreezeFailureDetailed('analysis-invalid-job-payload'))
      .toEqual({ kind: 'permanent', condition: 'invalid-input' })
  })

  it('判永久时落一条带条件的日志，判临时时不落（永久是重话，说它必须能复核）', () => {
    const logged: string[] = []
    const original = console.log
    console.log = (line: unknown) => { logged.push(String(line)) }
    try {
      expect(freezeFailureReasonCodeOf(new Error('analysis-missing-evidence:…:item-missing')))
        .toBe('signal-freeze-job-failed-permanent')
      expect(freezeFailureReasonCodeOf(new Error('timeout'))).toBe('signal-freeze-job-failed-transient')
    } finally { console.log = original }
    const permanentLines = logged.filter(line => line.includes('MI_ANALYSIS_FREEZE_FAILURE_PERMANENT'))
    expect(permanentLines).toHaveLength(1)
    // 日志里必须写清是哪一条把它判成永久。
    expect(permanentLines[0]).toContain('evidence-item-missing')
  })

  it('可重试集合只收临时那几种，永久码与历史混因码都不进', () => {
    const retryable = signalTriggerRetryPolicy.reasonCodes as readonly string[]
    expect(retryable).toContain('signal-freeze-job-failed-transient')
    expect(retryable).not.toContain('signal-freeze-job-failed-permanent')
    expect(retryable).not.toContain('signal-freeze-job-failed')
  })
})
