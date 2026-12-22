import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'

/** 分析级公共词：领域、可比性与通用缺口；具体数据系列的指标/日历/行情词归各能力。 */
export const briefingAnalysisVocabulary = Object.freeze({
  domain: Object.freeze({
    macro: '宏观', capital: '资金面', sentiment: '情绪', funding: '资金费率', 'cross-asset': '跨资产'
  }),
  comparability: Object.freeze({ comparable: '可比', 'not-comparable': '不可比' }),
  term: Object.freeze({ consensus: '市场预期值', actual: '实际值', previous: '前值' }),
  caveat: Object.freeze({
    'max-items-truncated': '证据条数已截断',
    'source-health-unavailable': '来源健康度不可用',
    'query-unavailable': '查询不可用',
    'query-empty': '查询结果为空',
    'evidence-unavailable': '证据不可用',
    'not-comparable': '与其他数据不可比',
    'domain-not-requested': '未请求该域',
    'query-not-run': '尚未执行查询',
    'observed-unverified': '来源身份未验证'
  })
}) satisfies MarketAnalysisVocabularyFragment
