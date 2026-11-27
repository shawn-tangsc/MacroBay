/**
 * 资金面卡三行行名各自指向的**来源页**（用户 2026-11-27：「稳定币的名字，BTC 和 ETF 的列表名字，都要
 * 支持点击，点击后打开原始的网站」）。
 *
 * 一处实现：表里渲染链接、用例断言目标地址，都读这里，不许在 JSX 里写第二份 URL 字面量——否则以后换
 * 来源，改一处、漏一处，读者点到的还是旧页面。
 *
 * 为什么是这三个地址：
 * - 稳定币：DefiLlama 的稳定币总览页，就是这张表那份逐日总供给的数据源；
 * - BTC / ETH：Farside 的两张 ETF 资金流表，也是这张卡 ETF 那一列的来源。
 */
export const capitalRowSourceUrls = Object.freeze({
  stablecoin: 'https://defillama.com/stablecoins',
  btc: 'https://farside.co.uk/btc/',
  eth: 'https://farside.co.uk/eth/'
} as const)

export type CapitalRowSource = keyof typeof capitalRowSourceUrls

export function capitalRowSourceUrl(source: CapitalRowSource): string {
  return capitalRowSourceUrls[source]
}