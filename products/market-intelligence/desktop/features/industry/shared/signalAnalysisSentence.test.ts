import { describe, expect, it } from 'vitest'

import type { SignalAnalysisStateView } from '../../../../service/intelligence/analysis/signalAnalysisState'
import { toSignalAnalysisBadge } from '../../../../contracts/signalAnalysisBadge'
import {
  signalAnalysisBadgeSentence,
  signalAnalysisSentence,
  type SignalAnalysisCopyLookup
} from './signalAnalysisSentence'

/**
 * 逐字相等，不是「非空 / 包含」：每个旧分支都给一句写死的期望串。
 * 查找器把查询原样拼成可读串，所以缺一个分隔符或查错表都会立刻对不上。
 */
const lookup: SignalAnalysisCopyLookup = (query) =>
  'code' in query ? `K[${query.part}:${query.code}]` : `K[${query.part}]`

const view = (patch: Partial<SignalAnalysisStateView>): SignalAnalysisStateView => ({
  analysisOffByReader: false,
  analysisState: 'not-triggered',
  ...patch
})

const expectBothEntries = (input: SignalAnalysisStateView | undefined, expected: string | undefined): void => {
  // 旧入口（服务状态）与徽章入口必须逐字相等；undefined 输入没有旧入口，只钉徽章。
  if (input !== undefined) expect(signalAnalysisSentence(input, lookup)).toBe(expected)
  expect(signalAnalysisBadgeSentence(toSignalAnalysisBadge(input), lookup)).toBe(expected)
}

describe('signalAnalysisSentence：搬前搬后逐字相等', () => {
  it('published → 状态句', () => {
    expectBothEntries(view({ analysisState: 'published' }), 'K[state:published]')
  })

  it('读者关掉 → offByReader 句', () => {
    expectBothEntries(view({ analysisOffByReader: true, analysisState: 'published' }), 'K[offByReader]')
  })

  it('还没轮到 / 已排队 / 没有这一行 → 一个字都不出现', () => {
    expectBothEntries(view({ analysisState: 'not-triggered' }), undefined)
    expectBothEntries(view({ analysisState: 'queued' }), undefined)
    expectBothEntries(undefined, undefined)
  })

  it('skipped → 状态句 + 分隔符 + 账本原因句', () => {
    expectBothEntries(
      view({ analysisState: 'skipped', analysisReason: 'signal-low-severity' }),
      'K[state:skipped]K[separator]K[skippedReason:signal-low-severity]'
    )
  })

  it('failed → 状态句 + 分隔符 + 运行失败原因句（不查错表）', () => {
    expectBothEntries(
      view({ analysisState: 'failed', analysisReason: 'analysis-timeout' }),
      'K[state:failed]K[separator]K[failedReason:analysis-timeout]'
    )
  })

  it('stopped → 只出中止原因句，不再拼状态词', () => {
    expectBothEntries(
      view({ analysisState: 'stopped', analysisReason: 'run-expired' }),
      'K[stoppedReason:run-expired]'
    )
  })

  it('原因码查不到 → 落「原因没记录」，与搬前一致', () => {
    const missing: SignalAnalysisCopyLookup = (query) => {
      if (!('code' in query)) return `K[${query.part}]`
      // 模拟码表里没有这个码：状态与分隔符照常，原因句查不到。
      return query.part === 'skippedReason' || query.part === 'failedReason' || query.part === 'stoppedReason'
        ? ''
        : `K[${query.part}:${query.code}]`
    }
    expect(signalAnalysisSentence(view({ analysisState: 'skipped', analysisReason: 'signal-x' }), missing))
      .toBe('K[state:skipped]K[separator]K[reasonUnknown]')
    expect(signalAnalysisSentence(view({ analysisState: 'failed', analysisReason: 'analysis-x' }), missing))
      .toBe('K[state:failed]K[separator]K[reasonUnknown]')
    expect(signalAnalysisSentence(view({ analysisState: 'stopped', analysisReason: 'run-x' }), missing))
      .toBe('K[reasonUnknown]')
  })
})
