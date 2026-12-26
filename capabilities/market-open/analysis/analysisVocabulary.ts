import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/**
 * market-open 自己持有的词：开盘场次、开盘这一档的叫法，以及开盘分析的缺口词。
 *
 * 开盘读数（价格窗口/持仓/费率/ETF/情绪/偏斜/日历）的指标名归各自数据系列的能力
 * （market-watch / derivatives / funds-ledger / sentiment / event-watch），这里不抄第二份；
 * 本包只经 `hooks.ts` 的 `contextMetrics` 声明它读哪些指标码。
 */
export const marketOpenAnalysisVocabulary = Object.freeze({
  term: Object.freeze({
    'scheduledOpen': '跨资产策略师',
    'session-open': '定时盘口',
    asia: '亚洲盘',
    europe: '欧洲盘',
    us: '美洲盘',
    'on-time': '准时开跑',
    'late-catch-up': '迟到补跑'
  }),
  caveat: Object.freeze({
    'session-open-summary-missing': '这一盘的 8 小时读数与判断这次没有读到',
    'session-history-missing': '这一档没有该时段历史读数',
    'session-plan-gap': '第二轮动作没跑起来，本次只留缺口段'
  })
}) satisfies MarketAnalysisVocabularyFragment
