import type { MarketAnalysisVocabularyFragment } from '@capabilities/shared-contracts'
import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../contracts/calendarFactMetrics'

/** 宏观日历/发布事实的中文词。 */
export const eventWatchAnalysisVocabulary = Object.freeze({
  metric: Object.freeze({
    [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredActual]: '公布值（读者自己录入）',
    [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus]: '市场预期（读者自己录入）',
    [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredSurprise]: '预期差（读者自己录入的数值算出）',
    'cpi-12-month-percent': 'CPI 年率',
    score: '评分',
    'event-name': '事件',
    'lifecycle-state': '生命周期',
    'scheduled-date': '计划日期',
    'scheduled-at': '计划时间',
    importance: '重要性',
    'official-release-date': '官方发布日期',
    actual: '实际值',
    previous: '前值',
    consensus: '市场预期',
    surprise: '预期差（实际−预期）'
  }),
  subject: Object.freeze({
    'consumer-price-index': '消费者物价指数', 'employment-situation': '就业形势', fomc: '美联储议息',
    pce: 'PCE 物价', 'core-pce': '核心 PCE', gdp: 'GDP',
    'economic-indicator': '经济指标', 'financial-event': '金融事件', 'central-bank-activity': '央行活动',
    'no-change': '维持不变', 'hike-25': '加息 25bp', 'hike-50-plus': '加息 50bp 以上',
    'cut-25': '降息 25bp', 'cut-50-plus': '降息 50bp 以上'
  }),
  eventName: Object.freeze({
    cpi: '消费者物价指数（CPI）', 'core-cpi': '核心 CPI', 'nonfarm-payrolls': '非农就业人数',
    unemployment: '失业率', 'average-hourly-earnings': '平均时薪', pce: 'PCE 物价', 'core-pce': '核心 PCE',
    gdp: 'GDP', fomc: '美联储议息会议'
  }),
  lifecycleState: Object.freeze({ scheduled: '待公布', released: '已公布', cancelled: '已取消' }),
  caveat: Object.freeze({
    'macro-calendar-unavailable': '经济日历不可用',
    'macro-calendar-empty': '经济日历为空',
    'macro-calendar-consensus-unavailable': '缺少市场预期值',
    'macro-calendar-query-not-wired': '经济日历未接线',
    'reader-entered-value': '读者自己录入的数值',
    'tier1-absent-in-month': '本月没有一级指标发布',
    'provider-title-is-display-name': '事件名取自提供方标题',
    'provider-surprise-not-comparable': '预期差不可计算',
    'provider-observation-identity-missing': '日历观测缺少稳定身份',
    'provider-observation-page-unavailable': '日历观测不可用',
    'provider-observation-pages-truncated': '日历观测分页已截断',
    'provider-observations-truncated': '日历观测条数已截断',
    'official-time-not-published': '官方未公布时间',
    'official-timezone-not-published': '官方未公布时区',
    'official-period-not-published-in-ics': '官方未公布统计期',
    'official-value-revised': '官方值已修订',
    'manual-ics-import': '手工导入日历',
    'bls-python-schedule': 'BLS 自动排期',
    'bea-official-rss-release-page': 'BEA 官方发布页'
  })
}) satisfies MarketAnalysisVocabularyFragment
