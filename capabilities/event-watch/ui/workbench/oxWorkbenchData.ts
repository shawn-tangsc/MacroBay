/** 丑牛 · 事件工作台的快照数据（来自 2026-12-23 工作台原型；文案键在 i18n/oxWorkbenchText.ts）。 */

export const oxWorkbenchCalendarCorners: Readonly<Record<number, string>> = Object.freeze({
  1: '+91', 2: '+59', 3: '+93', 4: '+69', 5: '+4', 6: '+2', 22: '+21'
})

export const oxWorkbenchCalendarEvents: Readonly<Record<number, readonly Readonly<{ text: string; cls?: string }>[]>> = Object.freeze({
  1: [{ text: '美国·营建支出' }, { text: 'ISM 制造业 PMI' }, { text: 'ISM 制造业就业' }, { text: 'ISM 制造业库存' }],
  2: [{ text: '美国·ADP 就业' }],
  3: [{ text: '美国·初请四周均值' }, { text: '美国·续请失业金' }, { text: '美国·初请失业金' }, { text: '美国·耐用品订单' }],
  4: [{ text: '美国·平均时薪 年率' }, { text: '美国·平均时薪（月率）' }, { text: '美国·新增就业' }, { text: '美国·失业率' }],
  8: [{ text: '美国·通胀预期' }, { text: '美国·贸易帐' }],
  9: [{ text: '美国·成屋销售 月率' }],
  10: [{ text: '美国·联邦基金利率' }, { text: '美国·利率声明' }, { text: '美国·发布会' }, { text: '美国·核心 CPI 年率' }],
  11: [{ text: '纳指年度重排', cls: 'struct' }],
  15: [{ text: '美国·PPI 年率' }, { text: '美国·PPI 月率' }],
  16: [{ text: '美国·零售 月率' }],
  18: [{ text: '四巫日', cls: 'exp' }, { text: '指数季度调整', cls: 'struct' }, { text: '纳指年度重排', cls: 'struct' }, { text: '美国·通胀预期' }],
  21: [{ text: '指数季度调整', cls: 'struct' }, { text: '纳指年度重排', cls: 'struct' }],
  23: [
    { text: '美国·核心 PCE 月率（季调）', cls: 'pend' }, { text: '美国·核心 PCE 年率', cls: 'pend' },
    { text: '美国·PCE 月率', cls: 'pend' }, { text: '美国·PCE 年率（季调）', cls: 'pend' }
  ],
  24: [{ text: '美股半日市 Christmas Eve', cls: 'hol' }],
  25: [{ text: '美股休市 Christmas Day', cls: 'hol' }, { text: '期权季度大到期', cls: 'exp' }]
})

export type OxEventRowData = Readonly<{
  t: string; c: string; n: string; k: string; queue?: boolean; muted?: boolean; extra?: string
}>
export type OxEventGroupData = Readonly<{ title: string; side: 'a' | 'b'; rows: readonly OxEventRowData[] }>

export const oxWorkbenchEventGroups: readonly OxEventGroupData[] = Object.freeze([
  { title: '期权到期 · 1 条', side: 'a', rows: [{ t: '16:00', c: '', n: '日到期', k: '' }] },
  { title: '一级指标 · 4 条', side: 'a', rows: [
    { t: '21:30', c: '美国', n: '核心 PCE 月率', k: '经济指标', extra: 'market' },
    { t: '21:30', c: '美国', n: '核心 PCE 年率（季调）', k: '经济指标', extra: 'market' },
    { t: '21:30', c: '美国', n: 'PCE 月率', k: '经济指标', extra: 'market' },
    { t: '21:30', c: '美国', n: 'PCE 年率（季调）', k: '经济指标', extra: 'market' }
  ] },
  { title: '一级指标 · 3 条', side: 'b', rows: [
    { t: '21:30', c: '美国', n: 'GDP 年化季率', k: '经济指标', queue: true },
    { t: '21:30', c: '美国', n: '个人收入', k: '经济指标', queue: true },
    { t: '21:30', c: '美国', n: '个人支出', k: '经济指标', queue: true }
  ] },
  { title: '高重要性事件 · 2 条', side: 'b', rows: [
    { t: '21:30', c: '美国', n: '实际个人消费支出(月率)', k: '经济指标', extra: 'market' },
    { t: '21:30', c: '美国', n: '个人消费支出(月率)', k: '经济指标', extra: 'market' }
  ] },
  { title: '其余 39 条', side: 'b', rows: [
    { t: '00:05', c: '德国', n: '出口物价指数 · 1/2 · 未提供', k: '经济指标', extra: 'market', muted: true },
    { t: '00:05', c: '德国', n: '出口物价指数 · 2/2 · 未提供', k: '经济指标', extra: 'market', muted: true }
  ] }
])
