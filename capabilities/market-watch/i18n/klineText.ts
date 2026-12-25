import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

/**
 * 行情 K 线图表模块的两语文案（market-watch 名下，经壳语言取）。
 * 所有可见字句、aria 名与原因句都只从这张表出，组件里不写字面量。
 */
export const marketKlineText = {
  'zh-CN': {
    title: '行情 K 线',
    subtitle: '本地已收盘 K 线 · 币安永续合约（fapi）',
    timeZone: '时区：{timeZone}',
    symbol: '品种',
    symbolBtc: 'BTC 永续',
    symbolEth: 'ETH 永续',
    interval: '周期',
    refresh: '刷新',
    refreshAria: '刷新 K 线',
    symbolAria: '选择品种',
    intervalAria: '选择 K 线周期',
    loading: '正在读取本地 K 线…',
    errorTitle: 'K 线读不到',
    errorReason: '本地读口返回不可用（{code}）。',
    retry: '重试',
    emptyTitle: '这段时间没有可画的 K 线',
    emptyReason: '可能在保留期之前，或这段确实没有交易。',
    emptyReasonRetention: '早于保留期：{interval} 只保留 {days} 天。',
    disabledTitle: 'K 线数据源未启用',
    disabledReason: '在来源设置里启用币安永续后才会继续采集。',
    gapMissing: '缺 {count} 根',
    cutoffKline: 'K 线截止',
    cutoffQuote: '实时报价',
    lastClosed: '最后已收盘：{time} · {price}',
    nextClose: '下一根收盘：{time}',
    quoteUnavailable: '报价读不到',
    quoteAsOf: '{price} · {time}',
    quoteSourceLabel: '来源：币安永续',
    noData: '—',
    toolCursor: '选择/平移',
    toolHorizontal: '水平线',
    toolTrend: '趋势线',
    toolHorizontalAria: '选择水平线工具',
    toolTrendAria: '选择趋势线工具',
    cursorAria: '回到选择/平移',
    toolGroupAria: '画线工具',
    toolSelected: '当前工具：{tool}',
    drawingsTitle: '画线',
    drawingsMine: '我的画线',
    drawingsAi: 'AI 画线',
    drawingsAiPending: 'AI 画线 · 尚未接入',
    drawingsEmpty: '还没有画线。选工具后在图上点两下就能画。',
    drawingsDeleteSelected: '删除选中',
    drawingsUserBadge: '我的',
    drawingsAiBadge: 'AI',
    drawingsSaveFailed: '画线没保存上，这张图还留到刷新前。',
    drawingsError: '画线读不到。',
    aiLineRule: 'AI 画线只读；我的画线可改可删。',
    sourceTitle: '数据源',
    sourceKline: 'K 线：币安永续 fapi · 本地已收盘',
    sourceQuote: '报价：币安永续最新价 · 同源',
    sourceRetention: '保留：{interval} 留 {retention}',
    retentionNever: '不删',
    retentionDays: '{days} 天',
    footer: '只画本地落库的已收盘 K 线；缺失用 —，断档留白，未收盘不画。',
    statusAvailable: '有数据',
    statusEmpty: '确实为空',
    statusUnavailable: '读不到',
    statusGap: '有断档',
    statusLoading: '加载中',
    statusDisabled: '未启用'
  },
  'en-US': {
    title: 'Market K-line',
    subtitle: 'Local closed candles · Binance perpetual (fapi)',
    timeZone: 'Time zone: {timeZone}',
    symbol: 'Symbol',
    symbolBtc: 'BTC perp',
    symbolEth: 'ETH perp',
    interval: 'Interval',
    refresh: 'Refresh',
    refreshAria: 'Refresh K-line',
    symbolAria: 'Choose symbol',
    intervalAria: 'Choose K-line interval',
    loading: 'Reading local K-line…',
    errorTitle: 'K-line unavailable',
    errorReason: 'The local reader returned unavailable ({code}).',
    retry: 'Try again',
    emptyTitle: 'No drawable candles in this window',
    emptyReason: 'The window may be before retention, or there really were no trades.',
    emptyReasonRetention: 'Before retention: {interval} is kept for {days} days only.',
    disabledTitle: 'K-line source is off',
    disabledReason: 'Turn on the Binance perpetual source in source settings to resume collection.',
    gapMissing: '{count} missing',
    cutoffKline: 'Candle cutoff',
    cutoffQuote: 'Live quote',
    lastClosed: 'Last closed: {time} · {price}',
    nextClose: 'Next close: {time}',
    quoteUnavailable: 'Quote unavailable',
    quoteAsOf: '{price} · {time}',
    quoteSourceLabel: 'Source: Binance perpetual',
    noData: '—',
    toolCursor: 'Select / pan',
    toolHorizontal: 'Horizontal line',
    toolTrend: 'Trend line',
    toolHorizontalAria: 'Select horizontal line tool',
    toolTrendAria: 'Select trend line tool',
    cursorAria: 'Back to select / pan',
    toolGroupAria: 'Drawing tools',
    toolSelected: 'Active tool: {tool}',
    drawingsTitle: 'Drawings',
    drawingsMine: 'My drawings',
    drawingsAi: 'AI drawings',
    drawingsAiPending: 'AI drawings · not connected yet',
    drawingsEmpty: 'No drawings yet. Pick a tool and place two clicks on the chart.',
    drawingsDeleteSelected: 'Delete selected',
    drawingsUserBadge: 'Mine',
    drawingsAiBadge: 'AI',
    drawingsSaveFailed: 'The drawing was not saved; it stays on this chart until refresh.',
    drawingsError: 'Drawings could not be read.',
    aiLineRule: 'AI drawings are read-only; my drawings can be edited and deleted.',
    sourceTitle: 'Sources',
    sourceKline: 'K-line: Binance perpetual fapi · local closed bars',
    sourceQuote: 'Quote: Binance perpetual last price · same source',
    sourceRetention: 'Retention: {interval} keeps {retention}',
    retentionNever: 'not deleted',
    retentionDays: '{days} days',
    footer: 'Only locally stored closed candles are drawn; missing values are —, gaps stay blank, forming bars are not drawn.',
    statusAvailable: 'Has data',
    statusEmpty: 'Truly empty',
    statusUnavailable: 'Unavailable',
    statusGap: 'Has gaps',
    statusLoading: 'Loading',
    statusDisabled: 'Off'
  }
} as const

export type MarketKlineTextLanguage = keyof typeof marketKlineText
export type MarketKlineText = (typeof marketKlineText)[MarketKlineTextLanguage]

const TABLES: Record<MarketKlineTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': new Map(Object.entries(marketKlineText['zh-CN'])),
  'en-US': new Map(Object.entries(marketKlineText['en-US']))
}

export function formatMarketKlineText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveMarketKlineText(
  language: MarketKlineTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = TABLES[language]
  const lookupKey = key.startsWith('kline.') ? key.slice('kline.'.length) : key
  const template = table?.get(key) ?? table?.get(lookupKey) ?? ''
  return template === '' ? '' : formatMarketKlineText(template, params)
}

/** 绑定当前壳层语言：与 market-watch 其余 UI 同一入口。 */
export function useMarketKlineTextKey(): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  const language = useShellLanguage()
  return useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveMarketKlineText(language as MarketKlineTextLanguage, key, params),
    [language]
  )
}
