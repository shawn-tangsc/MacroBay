import { describe, expect, it } from 'vitest'

import { resolveProductTextKey } from '../../../shared/i18n/productTextTable'
import type { SignalAnalysisReasonDomain } from '@capabilities/shared-contracts'
import { signalAnalysisBadgePolicy } from '@capabilities/shared-contracts'

import { SIGNAL_ANALYSIS_UNRECORDED_REASON } from '../../../../contracts/signalAnalysisBadge'
import type { SignalAnalysisStateView } from '../../../../service/intelligence/analysis/signalAnalysisState'
import { signalAnalysisSentence, signalAnalysisCopyLookup } from './signalAnalysisSentence'

/**
 * 读者原句**逐字**相等（中英两语），不是「非空 / 包含」，也不是合成查找器。
 *
 * 查表走生产用的那份 `signalAnalysisCopyLookup`：路径写错会解析成空串、句子落到「原因没记录」，
 * 这几条立刻红——2026-12-19 的那条真缺陷（`analysisTimeline` 多写了一层 `dashboard`）就是这种形状。
 */
const sentenceOf = (locale: 'zh-CN' | 'en-US', view: SignalAnalysisStateView | undefined): string | undefined =>
  view === undefined
    ? undefined
    : signalAnalysisSentence(view, signalAnalysisCopyLookup((key) => resolveProductTextKey(locale, key)))

const view = (patch: Partial<SignalAnalysisStateView>): SignalAnalysisStateView => ({
  analysisOffByReader: false,
  analysisState: 'not-triggered',
  ...patch
})

describe('signalAnalysisSentence：读者原句逐字相等（中文）', () => {
  it('published → 「分析已出，可以在时间轴里看到」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'published' }))).toBe('分析已出，可以在时间轴里看到')
  })

  it('读者关掉 → 「你关闭了自动分析，这条信号不会自动分析」', () => {
    expect(sentenceOf('zh-CN', view({ analysisOffByReader: true, analysisState: 'published' })))
      .toBe('你关闭了自动分析，这条信号不会自动分析')
  })

  it('还没轮到 / 已排队 / 没有这一行 → 一个字都不出现', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'not-triggered' }))).toBeUndefined()
    expect(sentenceOf('zh-CN', view({ analysisState: 'queued' }))).toBeUndefined()
    expect(sentenceOf('zh-CN', undefined)).toBeUndefined()
  })

  it('skipped 的牌子常量码先查 boardReasons → 「这次没有分析：这类情况只在看板标注，不单独分析」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'signal-low-marker-only' })))
      .toBe('这次没有分析：这类情况只在看板标注，不单独分析')
  })

  it('skipped 的账本码查 triggerStatus.reasons → 「这次没有分析：数据变化显著，已开始分析」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'significance-confirmed' })))
      .toBe('这次没有分析：数据变化显著，已开始分析')
  })

  it('failed 查 failureReasons → 「分析了但没成：模型调用超时，请重试。」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'failed', analysisReason: 'analysis-timeout' })))
      .toBe('分析了但没成：模型调用超时，请重试。')
  })

  it('stopped 只出原因句 → 「这次运行被取消了」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'stopped', analysisReason: 'run-cancelled' })))
      .toBe('这次运行被取消了')
  })

  it('已判但不达门槛自带结论：不拼「这次没有分析：」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'signal-below-baseline' })))
      .toBe('已判，三日累计未达常态的 2.5 倍')
  })

  it('原因缺失 → 直接「原因没记录」，不拿阶段名冒充码', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'failed' }))).toBe('原因没记录')
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped' }))).toBe('原因没记录')
    expect(sentenceOf('zh-CN', view({ analysisState: 'stopped' }))).toBe('原因没记录')
  })
})

describe('signalAnalysisSentence：读者原句逐字相等（英文）', () => {
  it('published', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'published' }))).toBe('The analysis is out; read it in the timeline')
  })

  it('读者关掉', () => {
    expect(sentenceOf('en-US', view({ analysisOffByReader: true })))
      .toBe('You turned auto-analysis off, so this signal will not be analysed automatically')
  })

  it('skipped 牌子常量码', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'skipped', analysisReason: 'signal-low-marker-only' })))
      .toBe('Not analysed this time: Marked on the panel only; no separate analysis')
  })

  it('failed', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'failed', analysisReason: 'analysis-timeout' })))
      .toBe('Analysed but did not succeed: Model invocation timed out. Retry.')
  })

  it('stopped', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'stopped', analysisReason: 'run-cancelled' })))
      .toBe('This run was cancelled')
  })

  it('原因缺失', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'failed' }))).toBe('Reason not recorded')
  })
})

describe('码表守卫：每个原因域在中英两语都有真实码表', () => {
  /**
   * 域 → 表映射。新增一个域而没在两张语言表里加行时，这里先红；
   * `decision-ledger` 是两张表且**有顺序**，所以它是一个数组。
   */
  const tablesOfDomain: Record<SignalAnalysisReasonDomain, readonly Readonly<{ path: (code: string) => string; codes: readonly string[] }>[]> = {
    'decision-ledger': [
      { path: (code) => `pages.intelligence.portal.dashboard.signalAnalysis.boardReasons.${code}`, codes: ['signal-low-marker-only', 'signal-window-not-consecutive', 'signal-baseline-insufficient', 'signal-below-baseline', 'signal-readiness-unavailable'] },
      { path: (code) => `pages.intelligence.portal.analysisTimeline.triggerStatus.reasons.${code}`, codes: ['significance-confirmed', 'calendar-unavailable'] }
    ],
    'analysis-run': [
      { path: (code) => `pages.intelligence.portal.analysisTimeline.failureReasons.${code}`, codes: ['analysis-timeout', 'analysis-provider-error'] }
    ],
    'analysis-stop': [
      { path: (code) => `pages.intelligence.portal.dashboard.signalAnalysis.stoppedReasons.${code}`, codes: ['run-cancelled', 'run-superseded', 'run-unrecognized', 'run-expired'] }
    ]
  }

  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const domain of signalAnalysisBadgePolicy.reasonDomains) {
      it(`${locale} · ${domain} 的每一张表、每一个码都有真字`, () => {
        const tables = tablesOfDomain[domain]
        expect(tables.length, `${domain} 必须有表`).toBeGreaterThan(0)
        for (const table of tables) {
          for (const code of table.codes) {
            expect(resolveProductTextKey(locale, table.path(code)), `${domain} · ${code}`).not.toBe('')
          }
        }
      })
    }
  }

  it('缺原因码的哨兵值不在任何一张码表里（不许被当成真码）', () => {
    const queries = [
      { part: 'skippedReason', code: SIGNAL_ANALYSIS_UNRECORDED_REASON },
      { part: 'failedReason', code: SIGNAL_ANALYSIS_UNRECORDED_REASON },
      { part: 'stoppedReason', code: SIGNAL_ANALYSIS_UNRECORDED_REASON }
    ] as const
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const lookup = signalAnalysisCopyLookup((key) => resolveProductTextKey(locale, key))
      for (const query of queries) expect(lookup(query), `${locale} · ${query.part}`).toBe('')
    }
  })
})
