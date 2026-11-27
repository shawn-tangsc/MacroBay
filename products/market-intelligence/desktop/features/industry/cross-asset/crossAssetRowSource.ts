/**
 * 市场状态表里美元 / 黄金两行行名各自指向的页面（用户 2026-11-27：「这里美元黄金的名字给我支持点击，
 * 点击后给我跳到最权威官方的美元、黄金的官方 url 界面上」）。
 *
 * 一处实现：表里渲染链接、用例断言目标地址，都读这里——不许在 JSX 里再写一份 URL 字面量，否则以后
 * 换页面，改一处、漏一处，读者点到的还是旧地址。
 *
 * 落点的判据是**那一页上有读者要找的那个数**，机构名权威但页面没数不算（2026-11-27 用户两次当场
 * 否掉这种页）：
 * - **美元 DXY**：一开始按「指数所有方」写了 ICE 的产品页，那页是合约规格书（交易时间、合约乘数、
 *   清算代码），实时报价要登录 WebICE 才看得到，点进去一个数字都没有。改成 TradingView 的美元指数
 *   页：公开、打开就是 DXY 的图表和数值（用户 2026-11-27 指定该地址）。
 * - **黄金 XAU**：LBMA（伦敦金银市场协会）是 LBMA Gold Price 的发布方，LBMA Gold Price 是现货金
 *   的官方基准价；这一行的 XAU 报价就是现货，所以点 LBMA 的金价页，而不是期货交易所。
 */
export const crossAssetRowSources = Object.freeze({
  dxy: Object.freeze({ url: 'https://www.tradingview.com/symbols/TVC-DXY/', site: 'TradingView' }),
  gold: Object.freeze({ url: 'https://www.lbma.org.uk/prices-and-data/lbma-gold-price', site: 'LBMA' })
} as const)

export type CrossAssetRowSourceId = keyof typeof crossAssetRowSources