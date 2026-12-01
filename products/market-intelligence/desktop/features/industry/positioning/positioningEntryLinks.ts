/**
 * 持仓卡四颗外链入口（用户 2026-11-27）：BTC / ETH 各两条——持仓名义额与资金费率。
 *
 * 闭集、纯数据：渲染层只按 `(asset, fact)` 取，URL 一个字都不在组件里拼。换页面只改这里一处，
 * 漏一处读者点到的还是旧地址（同一张卡两颗入口必须落在同一个站点、同一种口径）。
 *
 * 地址不带语言段（`/zh-CN/` 之类）：站点按浏览器语言自己跳，我们不去猜读者的语言。
 */
export type PositioningEntryAsset = 'btc' | 'eth'
export type PositioningEntryFact = 'funding' | 'notional'
export type PositioningEntryLinks = Readonly<
  Record<PositioningEntryAsset, Readonly<Record<PositioningEntryFact, string>>>
>

export const positioningEntryLinks: PositioningEntryLinks = Object.freeze({
  btc: Object.freeze({
    funding: 'https://www.binance.com/futures/funding-rate/BTCUSDT',
    notional: 'https://www.binance.com/futures/data/openInterestHist?symbol=BTCUSDT'
  }),
  eth: Object.freeze({
    funding: 'https://www.binance.com/futures/funding-rate/ETHUSDT',
    notional: 'https://www.binance.com/futures/data/openInterestHist?symbol=ETHUSDT'
  })
})
