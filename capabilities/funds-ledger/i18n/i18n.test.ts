import { describe, expect, it } from 'vitest'

import {
  fundsLedgerCapitalConditionsText,
  fundsLedgerTextKeys,
  resolveFundsLedgerText,
  type FundsLedgerTextLanguage
} from './tables'

const LOCALES: readonly FundsLedgerTextLanguage[] = ['zh-CN', 'en-US']

const UI_KEYS = [
  'pages.intelligence.portal.dashboard.capitalConditions.title',
  'pages.intelligence.portal.dashboard.capitalConditions.waiting',
  'pages.intelligence.portal.dashboard.capitalConditions.empty',
  'pages.intelligence.portal.dashboard.capitalConditions.contractMismatch',
  'pages.intelligence.portal.dashboard.capitalConditions.stablecoin',
  'pages.intelligence.portal.dashboard.capitalConditions.totalSupplySourceNote',
  'pages.intelligence.portal.dashboard.capitalConditions.stablecoinInsufficient',
  'pages.intelligence.portal.dashboard.capitalConditions.rowAsOf',
  'pages.intelligence.portal.dashboard.capitalConditions.todayRowName',
  'pages.intelligence.portal.dashboard.capitalConditions.flowDirections.inflow',
  'pages.intelligence.portal.dashboard.capitalConditions.shortFlowDirections.inflow',
  'pages.intelligence.portal.dashboard.capitalConditions.etfComparisonLagging',
  'pages.intelligence.portal.dashboard.capitalConditions.dailyDialogTitle',
  'pages.intelligence.portal.dashboard.capitalConditions.signalDetailDialogTitle',
  'pages.intelligence.portal.dashboard.capitalConditions.signalDetailGroupAnalysis',
  'pages.intelligence.portal.dashboard.capitalConditions.signalDetailGroupReadings',
  'pages.intelligence.portal.dashboard.capitalConditions.signalDetailGroupTime',
  'pages.intelligence.portal.dashboard.capitalConditions.signalDetailNote',
  'pages.intelligence.portal.dashboard.capitalConditions.signalDetailHelpLabel',
  'pages.intelligence.portal.dashboard.capitalConditions.signalInsufficientReason',
  'pages.intelligence.portal.dashboard.capitalConditions.lead.title',
  'pages.intelligence.portal.dashboard.capitalConditions.lead.windowHelp',
  'pages.intelligence.portal.dashboard.capitalConditions.lead.chartAria',
  'pages.intelligence.portal.dashboard.capitalConditions.lead.row.hy',
  'pages.intelligence.portal.dashboard.capitalConditions.lead.state.no-readings',
  'pages.intelligence.portal.dashboard.capitalConditions.lead.change.widen',
  'pages.intelligence.portal.data.temporarilyUnavailable',
  'pages.intelligence.portal.data.retry',
  'pages.intelligence.portal.data.sourcesNotEnabled',
  'pages.intelligence.portal.data.sourcesNotEnabledWithSource',
  'pages.intelligence.portal.dashboard.crossAsset.enableData'
] as const

describe('funds-ledger 包内两语文案表（T1）', () => {
  it('两语共有键集相等；差异只有语言专属的金额读法三键', () => {
    const zh = [...fundsLedgerTextKeys('zh-CN')].sort()
    const en = [...fundsLedgerTextKeys('en-US')].sort()
    const onlyZh = zh.filter((key) => !en.includes(key)).sort()
    const onlyEn = en.filter((key) => !zh.includes(key)).sort()
    expect(onlyZh).toEqual([
      'pages.intelligence.portal.dashboard.capitalConditions.a11yAmountWan',
      'pages.intelligence.portal.dashboard.capitalConditions.a11yAmountYi'
    ])
    expect(onlyEn).toEqual(['pages.intelligence.portal.dashboard.capitalConditions.a11yAmountMillion'])
    expect(zh.filter((key) => en.includes(key))).toEqual(en.filter((key) => zh.includes(key)))
  })

  it('每个键在两语都有非空句子', () => {
    for (const locale of LOCALES) {
      for (const key of fundsLedgerTextKeys(locale)) {
        expect(resolveFundsLedgerText(locale, key), `${locale} · ${key}`).not.toBe('')
      }
    }
  })

  it('包内 UI 用到的产品键在包内表里全有（不缺键）', () => {
    for (const key of UI_KEYS) {
      for (const locale of LOCALES) {
        expect(resolveFundsLedgerText(locale, key), `${locale} · ${key}`).not.toBe('')
      }
    }
  })

  it('面板文案对象取的是同一个 capitalConditions 块，关键句与查表一致', () => {
    for (const locale of LOCALES) {
      const text = fundsLedgerCapitalConditionsText(locale)
      expect(text.title).toBe(resolveFundsLedgerText(locale, 'pages.intelligence.portal.dashboard.capitalConditions.title'))
      expect(text.lead.title)
        .toBe(resolveFundsLedgerText(locale, 'pages.intelligence.portal.dashboard.capitalConditions.lead.title'))
      expect(resolveFundsLedgerText(locale, 'pages.intelligence.portal.dashboard.capitalConditions.signalDetailGroupAnalysis'))
        .not.toBe('')
    }
  })

  it('查不到返回空串；参数占位按调用方给的值替换', () => {
    for (const locale of LOCALES) {
      expect(resolveFundsLedgerText(locale, 'pages.intelligence.portal.dashboard.capitalConditions.no-such-key')).toBe('')
    }
    expect(resolveFundsLedgerText('zh-CN', 'pages.intelligence.portal.dashboard.capitalConditions.windowDays', { days: 7 }))
      .toBe('7 日')
    expect(resolveFundsLedgerText('en-US', 'pages.intelligence.portal.dashboard.capitalConditions.windowDays', { days: 7 }))
      .toBe('7-day')
  })
})
