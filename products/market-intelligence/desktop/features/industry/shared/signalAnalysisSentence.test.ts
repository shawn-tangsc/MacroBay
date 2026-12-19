import { describe, expect, it } from 'vitest'

import { derivativesTextKeys, resolveDerivativesText } from '@capabilities/derivatives/ui'

import { SIGNAL_ANALYSIS_STOP_REASONS, signalAnalysisBadgePolicy, toSignalAnalysisBadge } from '@capabilities/shared-contracts'

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { SIGNAL_ANALYSIS_UNRECORDED_REASON } from '@capabilities/shared-contracts'
import type { SignalAnalysisStateView } from '../../../../service/intelligence/analysis/signalAnalysisState'
import { signalAnalysisBadgeSentence, signalAnalysisCopyLookup } from '@capabilities/derivatives/ui'

/**
 * 读者原句**逐字**相等（中英两语），走生产用的那份查表器与真实 `productText`。
 *
 * 三个原因域都不拼外层状态词：读者只看到结果句或原因句。路径写错会解析成空串、句子落到
 * 「原因没记录」，下面每一条都会红。
 */
const sentenceOf = (locale: 'zh-CN' | 'en-US', view: SignalAnalysisStateView | undefined): string | undefined =>
  view === undefined
    ? undefined
    : signalAnalysisBadgeSentence(toSignalAnalysisBadge(view), signalAnalysisCopyLookup((key) => resolveDerivativesText(locale, key)))


const view = (patch: Partial<SignalAnalysisStateView>): SignalAnalysisStateView => ({
  analysisOffByReader: false,
  analysisState: 'not-triggered',
  ...patch
})

describe('signalAnalysisSentence：读者原句逐字相等（中文）', () => {
  it('published → 结果句', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'published' }))).toBe('分析已出，可以在时间轴里看到')
  })

  it('读者关掉 → off-by-reader 句', () => {
    expect(sentenceOf('zh-CN', view({ analysisOffByReader: true, analysisState: 'published' })))
      .toBe('你关闭了自动分析，这条信号不会自动分析')
  })

  it('还没轮到 / 已排队 / 没有这一行 → 一个字都不出现', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'not-triggered' }))).toBeUndefined()
    expect(sentenceOf('zh-CN', view({ analysisState: 'queued' }))).toBeUndefined()
    expect(sentenceOf('zh-CN', undefined)).toBeUndefined()
  })

  it('skipped 牌码 → 只出原因句（不再有「这次没有分析：」）', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'signal-low-marker-only' })))
      .toBe('这类情况只在看板标注，不单独分析')
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'signal-readiness-unavailable' })))
      .toBe('这次没读到数据，还判不了')
  })

  it('skipped 账本码 → 只出原因句', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'significance-confirmed' })))
      .toBe('数据变化显著，已开始分析')
  })

  it('已判但不达门槛 → 产品定稿那句（完整句，无外层词）', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'skipped', analysisReason: 'signal-below-baseline' })))
      .toBe('三日累计没到常态门槛，这次没有自动分析')
  })

  it('failed → 只出原因句（不再有「分析了但没成：」）', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'failed', analysisReason: 'analysis-timeout' })))
      .toBe('模型调用超时，请重试。')
  })

  it('stopped → 只出原因句', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'stopped', analysisReason: 'run-cancelled' })))
      .toBe('这次运行被取消了')
  })

  it('stopped 的事件过时效码（analysis-event-stale）回落到失败码表，不说成「被取代」', () => {
    expect(sentenceOf('zh-CN', view({ analysisState: 'stopped', analysisReason: 'analysis-event-stale' })))
      .toBe('这条新闻讲的事已经过去很久（超过时效），没有解读、也没有推送。')
  })

  it('stopped 的重启过期码（restart-expired）有自己的句子，不落「原因没记录」也不是事件过时效', () => {
    const sentence = sentenceOf('zh-CN', view({ analysisState: 'stopped', analysisReason: 'restart-expired' }))
    expect(sentence).toBe('重启后这次分析已过期，没有再补跑。')
    expect(sentence).not.toBe('原因没记录')
    expect(sentence).not.toBe('这条新闻讲的事已经过去很久（超过时效），没有解读、也没有推送。')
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

  it('skipped 牌码', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'skipped', analysisReason: 'signal-low-marker-only' })))
      .toBe('Marked on the panel only; no separate analysis')
  })

  it('failed', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'failed', analysisReason: 'analysis-timeout' })))
      .toBe('Model invocation timed out. Retry.')
  })

  it('stopped', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'stopped', analysisReason: 'run-cancelled' })))
      .toBe('This run was cancelled')
  })

  it('stopped with the stale failure code falls back to the failure table', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'stopped', analysisReason: 'analysis-event-stale' })))
      .toBe('The event this story reports happened too long ago to interpret, so it was not published or pushed.')
  })

  it('stopped with restart-expired has its own sentence', () => {
    const sentence = sentenceOf('en-US', view({ analysisState: 'stopped', analysisReason: 'restart-expired' }))
    expect(sentence).toBe('This analysis expired across the restart and was not caught up.')
    expect(sentence).not.toBe('Reason not recorded')
    expect(sentence).not.toBe('The event this story reports happened too long ago to interpret, so it was not published or pushed.')
  })

  it('已判但不达门槛', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'skipped', analysisReason: 'signal-below-baseline' })))
      .toBe('The three-day total stayed under the normal threshold, so this was not analysed')
  })

  it('原因缺失', () => {
    expect(sentenceOf('en-US', view({ analysisState: 'failed' }))).toBe('Reason not recorded')
  })
})

describe('码表守卫：每个原因域的每个码在中英两语都有真实句子', () => {
  const locales = ['zh-CN', 'en-US'] as const
  const base = 'signalAnalysis'
  const trigger = 'triggerStatus'
  const failures = 'failureReasons'

  /** `analysis-stop` 的码源是投射器用的那份闭集。 */
  it('analysis-stop：闭集四个码，两语都有句子', () => {
    for (const locale of locales) {
      for (const code of SIGNAL_ANALYSIS_STOP_REASONS) {
        expect(resolveDerivativesText(locale, `${base}.stoppedReasons.${code}`), `${locale} · ${code}`).not.toBe('')
      }
    }
  })

  /** `decision-ledger`：牌子常量两条 + 账本可达码（账本表每一个键）都要有句子。 */
  it('decision-ledger：牌码与账本码两语都有句子，且两表不重码', () => {
    for (const locale of locales) {
      const board = ['signal-low-marker-only', 'signal-readiness-unavailable'] as const
      for (const code of board) expect(resolveDerivativesText(locale, `${base}.boardReasons.${code}`), code).not.toBe('')
      // 账本表每一个键都必须有句子（表本身就是码源；账本行带什么码，读者就得看到什么原因）。
      const ledgerKeys = ledgerReasonKeys(locale)
      expect(ledgerKeys.length).toBeGreaterThan(10)
      for (const code of ledgerKeys) expect(resolveDerivativesText(locale, `${trigger}.reasons.${code}`), code).not.toBe('')
      // 一个码一份文案：board 与账本表不许有同名键（否则牌子先查会悄悄换句）。
      const boardKeys = boardReasonKeys(locale)
      expect(boardKeys.filter((code) => ledgerKeys.includes(code))).toEqual([])
    }
  })

  /** `analysis-run`：失败码表每个键都在错误码注册表里，且两语都有句子。 */
  it('analysis-run：失败码逐码有句子，且都是注册码', () => {
    const registered = new Set<string>(Object.values(MARKET_ANALYSIS_ERROR_CODES))
    for (const locale of locales) {
      const keys = failureReasonKeys(locale)
      expect(keys.length).toBeGreaterThan(10)
      for (const code of keys) {
        expect(registered.has(code), `${code} 不在错误码注册表里`).toBe(true)
        expect(resolveDerivativesText(locale, `${failures}.${code}`), `${locale} · ${code}`).not.toBe('')
      }
    }
  })

  it('缺原因码的哨兵值不在任何一张码表里（不许被当成真码）', () => {
    const queries = [
      { part: 'skippedReason', code: SIGNAL_ANALYSIS_UNRECORDED_REASON },
      { part: 'failedReason', code: SIGNAL_ANALYSIS_UNRECORDED_REASON },
      { part: 'stoppedReason', code: SIGNAL_ANALYSIS_UNRECORDED_REASON }
    ] as const
    for (const locale of locales) {
      const lookup = signalAnalysisCopyLookup((key) => resolveDerivativesText(locale, key))
      for (const query of queries) expect(lookup(query), `${locale} · ${query.part}`).toBe('')
    }
  })

  it('徽章的域闭集与文案表对得上（新增域必须带表）', () => {
    expect(signalAnalysisBadgePolicy.reasonDomains).toEqual(['decision-ledger', 'analysis-run', 'analysis-stop'])
  })
})

/** 从真实文案表取出键集：不另写白名单，避免「守卫自己维护第二张表」。 */
function ledgerReasonKeys(locale: 'zh-CN' | 'en-US'): string[] {
  return tableKeys(locale, 'triggerStatus.reasons')
}

function boardReasonKeys(locale: 'zh-CN' | 'en-US'): string[] {
  return tableKeys(locale, 'signalAnalysis.boardReasons')
}

function failureReasonKeys(locale: 'zh-CN' | 'en-US'): string[] {
  // 这张表除了码还挂着两行作者句（`failureAuthor` / `failureAuthorUnknown`）：它们不是码。
  const nonCodes = ['failureAuthor', 'failureAuthorUnknown']
  const keys = tableKeys(locale, 'failureReasons')
  expect(keys.filter((key) => nonCodes.includes(key)).sort()).toEqual([...nonCodes].sort())
  return keys.filter((key) => key.startsWith('analysis-'))
}

function tableKeys(locale: 'zh-CN' | 'en-US', prefix: string): string[] {
  // 键集只能从表里读：`productText` 没有按前缀列键的 API，所以逐个已知码不行；用展平键表。
  const all = [...derivativesTextKeys(locale)]
  const head = `${prefix}.`
  return all.filter((key) => key.startsWith(head) && !key.slice(head.length).includes('.')).map((key) => key.slice(head.length))
}
