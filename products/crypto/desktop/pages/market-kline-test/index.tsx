import type { ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'
import { MarketKlinePage } from '@capabilities/market-watch/ui'

/** 测试菜单承载页：只做薄壳，页面实现归 market-watch。 */
export default function MarketKlineTestPage(): ReactElement {
  return (
    <ErrorBoundary scope="market-kline-test-page">
      <MarketKlinePage />
    </ErrorBoundary>
  )
}
