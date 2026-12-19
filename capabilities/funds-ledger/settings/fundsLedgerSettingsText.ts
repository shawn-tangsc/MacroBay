import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * funds-ledger 设置面的两语文案（S3）。
 *
 * 搬前这些句子住在产品 `productText.ts`（`settings.intelligenceSources.*` 与
 * `pages.intelligence.portal.analysisWorkspace.readableNames.domain.capital`）；
 * 设置界面归能力包后，由本包持有——**逐字照抄，不借搬迁改字**。
 *
 * 共享展示件（`cellRow` / `BusinessCardFrequencyRow` / `FrequencyReadout`）按旧键名取文案，
 * 所以这里保留 `settings.intelligenceSources.*` 的键名；解析器由本组件自己提供，不 import 产品。
 */
const ZH_CN = {
  'fundsLedger.settings.capital.title': '资金面',
  'fundsLedger.settings.capital.cells.stablecoin': '稳定币',
  'fundsLedger.settings.capital.cells.etf': 'ETF',
  'fundsLedger.settings.capital.cells.etfFallback': 'ETF（备用）',
  'fundsLedger.settings.sourceNames.defillama-stablecoins': 'DeFiLlama 稳定币',
  'fundsLedger.settings.sourceNames.cryptoetf-etf-flows': 'CryptoETF ETF 净流入',
  'fundsLedger.settings.sourceNames.0xrouter-aggregate-provider': '0xRouter 接入凭据',
  'fundsLedger.settings.loading': '加载中…',
  'fundsLedger.settings.unreadable': '这一页的设置读不到。',
  'settings.intelligenceSources.openSourceConfig': '打开 {name} 的配置',
  'settings.intelligenceSources.cellEnabled.disable': '停用 {cell} 这一格',
  'settings.intelligenceSources.cellEnabled.enable': '启用 {cell} 这一格',
  'settings.intelligenceSources.saveFailed': '保存失败，请重试。',
  'settings.intelligenceSources.saveFailureRetry': '重试',
  'settings.intelligenceSources.collectionPolicy.collectionPreset': '采集预设',
  'settings.intelligenceSources.collectionPolicy.frequency': '频率',
  'settings.intelligenceSources.collectionPolicy.builtinCadence': '内置频率',
  'settings.intelligenceSources.collectionPolicy.builtinCadenceNote': '这个源的采集节奏由产品内置，不能在这里调整。',
  'settings.intelligenceSources.collectionPolicy.builtinCadenceNoteAria': '内置频率说明',
  'settings.intelligenceSources.collectionPolicy.manualPresetNoteAria': '采集预设说明',
  'settings.intelligenceSources.collectionPolicy.notConfigurableAria': '这一行不能修改的说明',
  'settings.intelligenceSources.collectionPolicy.onDemandValue': '按需读取',
  'settings.intelligenceSources.collectionPolicy.onDemandNote': '画图时才读取，不需要设置采集节奏。',
  'settings.intelligenceSources.collectionPolicy.presets.manual': '手动',
  'settings.intelligenceSources.collectionPolicy.presets.balanced': '均衡',
  'settings.intelligenceSources.collectionPolicy.presets.frequent': '高频',
  'settings.intelligenceSources.collectionPolicy.durationMinutes': '{count} 分钟',
  'settings.intelligenceSources.collectionPolicy.durationHours': '{count} 小时',
  'settings.intelligenceSources.collectionPolicy.readoutNextAt': '间隔 {interval} · 约 {time}',
  'settings.intelligenceSources.collectionPolicy.readoutRunning': '间隔 {interval} · 正在采集',
  'settings.intelligenceSources.collectionPolicy.readoutNotStarted': '间隔 {interval} · 尚未开始',
  'settings.intelligenceSources.collectionPolicy.readoutNextUnreadable': '间隔 {interval} · 下次读不到',
  'settings.intelligenceSources.collectionPolicy.readoutManual': '手动：不自动采集',
  'settings.intelligenceSources.collectionPolicy.readoutDisabled': '未启用，不采集',
  'settings.intelligenceSources.collectionPolicy.readoutUnscheduled': '未安排',
  'settings.intelligenceSources.collectionPolicy.readoutScheduleUnreadable': '这次没读到采集排期，所以间隔和下次都没有显示。',
  'settings.intelligenceSources.collectionPolicy.presetIntervalsNote': '网页 30 分钟 / RSS 15 分钟 / 接口 10 分钟 / 状态页 2 分钟 / 宏观指标 6 小时；频繁约为均衡的 1/3，最快是状态页每分钟一次。',
  'settings.intelligenceSources.collectionPolicy.nextIsEstimateNote': '「下次」是推算的，会随任务队列前后浮动，不是承诺时刻；正在采集时不给倒计时。',
  'settings.intelligenceSources.collectionPolicy.readoutEdgesNote': '手动档只在点按钮或事件驱动时采，没有下次；排期读不到就写读不到，不写 0、也不写从未。'
} as const

type FundsLedgerSettingsTextKey = keyof typeof ZH_CN

const EN_US: Record<FundsLedgerSettingsTextKey, string> = {
  'fundsLedger.settings.capital.title': 'Capital',
  /* 旧屏这三格卡头是中文字面量，英文界面也显示同一份字面量；搬包照原样，不借搬迁改字。 */
  'fundsLedger.settings.capital.cells.stablecoin': '稳定币',
  'fundsLedger.settings.capital.cells.etf': 'ETF',
  'fundsLedger.settings.capital.cells.etfFallback': 'ETF（备用）',
  'fundsLedger.settings.sourceNames.defillama-stablecoins': 'DeFiLlama stablecoins',
  'fundsLedger.settings.sourceNames.cryptoetf-etf-flows': 'CryptoETF ETF flows',
  'fundsLedger.settings.sourceNames.0xrouter-aggregate-provider': '0xRouter credential anchor',
  'fundsLedger.settings.loading': 'Loading…',
  'fundsLedger.settings.unreadable': 'This page could not read its settings.',
  'settings.intelligenceSources.openSourceConfig': 'Open the settings for {name}',
  'settings.intelligenceSources.cellEnabled.disable': 'Stop reading the {cell} cell',
  'settings.intelligenceSources.cellEnabled.enable': 'Read the {cell} cell again',
  'settings.intelligenceSources.saveFailed': 'Save failed. Try again.',
  'settings.intelligenceSources.saveFailureRetry': 'Retry',
  'settings.intelligenceSources.collectionPolicy.collectionPreset': 'Collection Preset',
  'settings.intelligenceSources.collectionPolicy.frequency': 'Frequency',
  'settings.intelligenceSources.collectionPolicy.builtinCadence': 'Built-in cadence',
  'settings.intelligenceSources.collectionPolicy.builtinCadenceNote': 'This source is collected on a cadence built into the product; it cannot be changed here.',
  'settings.intelligenceSources.collectionPolicy.builtinCadenceNoteAria': 'About the built-in cadence',
  'settings.intelligenceSources.collectionPolicy.manualPresetNoteAria': 'About the collection preset',
  'settings.intelligenceSources.collectionPolicy.notConfigurableAria': 'About why this row cannot be changed',
  'settings.intelligenceSources.collectionPolicy.onDemandValue': 'On demand',
  'settings.intelligenceSources.collectionPolicy.onDemandNote': 'Read only when the chart draws; there is no collection cadence to set.',
  'settings.intelligenceSources.collectionPolicy.presets.manual': 'Manual',
  'settings.intelligenceSources.collectionPolicy.presets.balanced': 'Balanced',
  'settings.intelligenceSources.collectionPolicy.presets.frequent': 'Frequent',
  'settings.intelligenceSources.collectionPolicy.durationMinutes': '{count} minutes',
  'settings.intelligenceSources.collectionPolicy.durationHours': '{count} hours',
  'settings.intelligenceSources.collectionPolicy.readoutNextAt': 'Every {interval} · about {time}',
  'settings.intelligenceSources.collectionPolicy.readoutRunning': 'Every {interval} · collecting now',
  'settings.intelligenceSources.collectionPolicy.readoutNotStarted': 'Every {interval} · not started yet',
  'settings.intelligenceSources.collectionPolicy.readoutNextUnreadable': 'Every {interval} · next run unreadable',
  'settings.intelligenceSources.collectionPolicy.readoutManual': 'Manual: no automatic collection',
  'settings.intelligenceSources.collectionPolicy.readoutDisabled': 'Disabled, not collected',
  'settings.intelligenceSources.collectionPolicy.readoutUnscheduled': 'Not scheduled',
  'settings.intelligenceSources.collectionPolicy.readoutScheduleUnreadable': 'The collection schedule could not be read this time, so neither the interval nor the next run is shown.',
  'settings.intelligenceSources.collectionPolicy.presetIntervalsNote': 'Web pages 30 minutes / RSS 15 minutes / APIs 10 minutes / status pages 2 minutes / macro metrics 6 hours; Frequent is about 1/3 of Balanced, and the fastest is once a minute on status pages.',
  'settings.intelligenceSources.collectionPolicy.nextIsEstimateNote': '“Next” is derived from the interval and drifts with the job queue; it is not a promised time, and no countdown is shown while a run is in progress.',
  'settings.intelligenceSources.collectionPolicy.readoutEdgesNote': 'Manual only collects on demand or on an event, so it has no next run; when the schedule cannot be read it says so instead of showing 0 or “never”.'
}

export type FundsLedgerSettingsLanguage = AppLanguage

const COPY: Record<FundsLedgerSettingsLanguage, Readonly<Record<string, string>>> = {
  'zh-CN': ZH_CN,
  'en-US': EN_US
}

/** 键 → 句子；未知键返回键本身（与产品 `resolveProductTextKey` 的查不到行为一致，便于测试抓漏键）。 */
export function resolveFundsLedgerSettingsText(language: FundsLedgerSettingsLanguage, key: string): string {
  return COPY[language]?.[key] ?? ZH_CN[key as FundsLedgerSettingsTextKey] ?? key
}

/** 当前语言的文案解析器（供共享展示件只收 `(key) => string` 的接口使用）。 */
export function fundsLedgerSettingsCopy(language: FundsLedgerSettingsLanguage): Readonly<Record<string, string>> {
  return COPY[language] ?? ZH_CN
}

export type { FundsLedgerSettingsTextKey }
