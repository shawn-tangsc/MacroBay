/**
 * 市场状态表里美元 / 黄金两行行名各自指向的**官方页面**（用户 2026-11-27：「这里美元黄金的名字给我
 * 支持点击，点击后给我跳到最权威官方的美元、黄金的官方 url 界面上」）。
 *
 * 一处实现：表里渲染链接、用例断言目标地址，都读这里——不许在 JSX 里再写一份 URL 字面量，否则以后
 * 换页面，改一处、漏一处，读者点到的还是旧地址。
 *
 * 为什么是这两个地址：
 * - **美元 DXY**：这个指数就是 ICE 的（那一页原文写着 The U.S. Dollar Index … is the exclusive
 *   property of ICE Data Indices, LLC，六种构成货币与权重也在那一页），所以点指数所有方的产品页，
 *   不是任何转载站或行情聚合站。
 * - **黄金 XAU**：LBMA（伦敦金银市场协会）自述是贵金属的独立权威，LBMA Gold Price 是现货金的
 *   官方基准价；这一行的 XAU 报价就是现货，所以点 LBMA 的金价页，而不是期货交易所。
 *
 * `site` 只用于读屏名（「在 ICE 上打开…」）：站点名是事实数据，不塞进文案模板里拼。
 */
export const crossAssetRowSources = Object.freeze({
  dxy: Object.freeze({ url: 'https://www.ice.com/products/194/US-Dollar-Index-Futures', site: 'ICE' }),
  gold: Object.freeze({ url: 'https://www.lbma.org.uk/prices-and-data/lbma-gold-price', site: 'LBMA' })
} as const)

export type CrossAssetRowSourceId = keyof typeof crossAssetRowSources