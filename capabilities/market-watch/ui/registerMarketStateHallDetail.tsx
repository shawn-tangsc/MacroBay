import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'

import { marketStateDetailContent } from './zodiacHallDetailMarketState'

/**
 * 子鼠（市场状态）的殿详情注册：数据整单缺席时退回壳的通用默认块，不留空槽。
 * 由产品页面模块显式调用（与寅虎恐贪同形）；能力包不 import 产品。
 */
export function registerMarketStateHallDetail(): void {
  registerHallDetailContent('zodiac-rat', (detail, resolveText) => {
    const content = marketStateDetailContent(detail as never, resolveText)
    return content ?? (resolveHallDetailDefault('zodiac-rat')?.(detail, resolveText) ?? null)
  })
}
