/**
 * 「这一拍是哪一种环境」的五句读者描述（**全仓唯一一份**，中英各一份）。
 *
 * 为什么抽出来：同一句话今天有两处要读它——跨资产卡的判读（`productText` 的 `reading.stories`）
 * 与盘中环境通知的第二行（通知文案表）。复制一份就是两份来源，改一处漏一处；而通知文案端口只认
 * 通知那张表，直接跨表引用解析不到。所以把句子放在这里，两张表**引用同一个对象**，不复制值。
 *
 * 纯数据：不 import 任何运行时模块，服务侧与渲染层都能读。
 * 键与 `crossAssetReadingScenarios` 的 `id` 一一对应（用例守着）。
 */
export const crossAssetReadingStoryIds = Object.freeze([
  'risk-off', 'discount-rate', 'risk-on', 'risk-on-recovery', 'crypto-specific'
] as const)

export type CrossAssetReadingStoryId = (typeof crossAssetReadingStoryIds)[number]

export type CrossAssetReadingStoryCopy = Readonly<Record<CrossAssetReadingStoryId, string>>

export const crossAssetReadingStoryCopy: Readonly<Record<'zh-CN' | 'en-US', CrossAssetReadingStoryCopy>> = Object.freeze({
  'zh-CN': Object.freeze({
    'risk-off': '美元和黄金被买，股票和 BTC 一起跌',
    'discount-rate': '美元涨、黄金跌，股票和 BTC 一起跌',
    'risk-on': '美元跌，黄金、股票、BTC 一起涨',
    'risk-on-recovery': '美元跌，黄金被卖，股票和 BTC 一起涨',
    'crypto-specific': '美元、黄金、股票都没什么变化，只有 BTC 在动'
  }),
  'en-US': Object.freeze({
    'risk-off': 'The dollar and gold are being bought, stocks and BTC fall together',
    'discount-rate': 'The dollar rises, gold falls, stocks and BTC fall together',
    'risk-on': 'The dollar falls; gold, stocks and BTC rise together',
    'risk-on-recovery': 'The dollar falls, gold is sold, stocks and BTC rise together',
    'crypto-specific': 'The dollar, gold and stocks have barely moved; only BTC is moving.'
  })
})
