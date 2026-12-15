/**
 * 上屏数值的**可解释性**（2026-12-11，用户：每个数都要能回答「取哪个字段、什么算式、什么时点」）。
 *
 * 每个槽位在 DOM 上带一份 `data-cockpit-trace`（JSON），卡面根节点写一次；
 * 读者看不到它，排障与验收用得上——「这个数从哪来」不用再靠翻代码。
 * 表里的字段名与源文件真实字段一致；算式写成人能读懂的一句话。
 */
export const COCKPIT_TRACE_FIELDS = Object.freeze({
  obsPrice: Object.freeze({ field: 'crossAssetSnapshot.quotes[asset].price', formula: '直接显示（行情快照，与子鼠卡同源）' }),
  obsChange24h: Object.freeze({ field: 'positioning.change{Btc|Eth}.h24Pct', formula: '源侧 24h 变化，缺则用末点 vs 24 小时前（96 格）' }),
  obsAsOf: Object.freeze({ field: 'positioning.pointAt ?? newestReadingAt', formula: '读数时刻（跟读者时区）' }),
  lv1: Object.freeze({ field: 'positioning.change{Btc|Eth}.h24Pct', formula: '持仓名义额 24 小时变化 %' }),
  lv2: Object.freeze({ field: '同 lv1', formula: '方向词：>0 流入 / <0 流出 / =0 走平' }),
  mv1: Object.freeze({ field: 'liquidation.levels（并带后近侧边上沿）', formula: '(现价 − 下带上沿) / 现价 × 100' }),
  mv2: Object.freeze({ field: 'liquidation.levels（并带后上方第一道墙）', formula: '(上方墙 − 现价) / 现价 × 100' }),
  rv1: Object.freeze({ field: 'positioning[asset].at(-1).notionalUsd', formula: '直接显示（末点）' }),
  rv2: Object.freeze({ field: 'positioning[asset] 近 7 日最小/最大', formula: '区间下沿–上沿（美元）' }),
  fundVal: Object.freeze({ field: 'funding[asset].at(-1).ratePercent', formula: '已是百分数，按 4 位有效数字印' }),
  ratios: Object.freeze({ field: 'ratio.points.{topAccounts|allAccounts|topPositions}.at(-1).ratio', formula: '三条序列末点，各取各的' }),
  rail: Object.freeze({ field: 'quote.price + risk.bandPrice/overheadPrice', formula: '内容范围（旗 + 现价）上下各加 10%，步长取 1/2/5×10^k' }),
  oiCurve: Object.freeze({ field: 'positioning[asset] 末 7 天 notionalUsd', formula: '按时间升序采样 ≤120 点，等距折线' })
})

export type CockpitTraceSlot = keyof typeof COCKPIT_TRACE_FIELDS

/** 根节点上那份 `data-cockpit-trace`：字段表 + 这次的 asOf（时点）。 */
export function cockpitTracePayload(asOf: string | undefined): string {
  return JSON.stringify({
    ...(asOf === undefined ? {} : { asOf }),
    values: COCKPIT_TRACE_FIELDS
  })
}
