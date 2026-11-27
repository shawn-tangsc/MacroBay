/**
 * 市场状态表里美元 / 黄金两行行名各自指向的页面（用户 2026-11-27：「这里美元黄金的名字给我支持点击，
 * 点击后给我跳到最权威官方的美元、黄金的官方 url 界面上」）。
 *
 * 一处实现：表里渲染链接、用例断言目标地址，都读这里——不许在 JSX 里再写一份 URL 字面量，否则以后
 * 换页面，改一处、漏一处，读者点到的还是旧地址。
 *
 * 落点的判据是**那一页上有读者要找的那个数**，机构名权威但页面没数不算（2026-11-27 用户两次当场
 * 否掉这种页，最后指定了两条 TradingView 的地址）：
 * - **美元 DXY**：先按「指数所有方」写了 ICE 的产品页，那页是合约规格书（交易时间、合约乘数、
 *   清算代码），实时报价要登录 WebICE 才看得到，点进去一个数字都没有。
 * - **黄金 XAU**：LBMA 是 LBMA Gold Price 的发布方，但它的免费页只讲这个基准价由谁管理、怎么拍卖，
 *   价格表在 portal.lbma.org.uk，要登录才看得到；XAU 这一行是现货，所以走现货报价页。
 * - **纳斯达克 100**：这一行可能显示指数本尊，也可能退到 QQQ 代理（`indexSource === 'proxy'`）；
 *   链接永远指向指数本尊的官方页——纳斯达克自己挂的 NDX 页面，不点 QQQ 的 ETF 页，那是另一只标的。
 * - **BTC / ETH**：这两个没有「官方发布方」这回事（不像指数有所有方、现货有基准价发布方），所以取
 *   公开报价页的现货对，BTC 走 `BTCUSD`、ETH 走 `ETHUSD`，读者打开就是这两个币的美元现货走势。
 *
 * `site` 只用于读屏名（「在 {site} 查看…」）：站点名是事实数据，不塞进文案模板里拼。站点不是发布方
 * 时，读屏名也不许说「官方」（用户 2026-11-27 定）。
 */
export const crossAssetRowSources = Object.freeze({
  dxy: Object.freeze({ url: 'https://www.tradingview.com/symbols/TVC-DXY/', site: 'TradingView' }),
  gold: Object.freeze({ url: 'https://www.tradingview.com/symbols/XAUUSD/', site: 'TradingView' }),
  index: Object.freeze({ url: 'https://www.nasdaq.com/market-activity/index/ndx', site: 'Nasdaq' }),
  btc: Object.freeze({ url: 'https://www.tradingview.com/symbols/BTCUSD/', site: 'TradingView' }),
  eth: Object.freeze({ url: 'https://www.tradingview.com/symbols/ETHUSD/', site: 'TradingView' })
} as const)

export type CrossAssetRowSourceId = keyof typeof crossAssetRowSources