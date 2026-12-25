import { Suspense, lazy, type ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'

/** 测试菜单承载页：只做薄壳，页面实现归 market-watch；能力 UI 在点开这一页时才加载。 */
const MarketKlinePage = lazy(async () => {
  const module = await import('@capabilities/market-watch/ui')
  return { default: module.MarketKlinePage }
})

export default function MarketKlineTestPage(): ReactElement {
  return (
    <ErrorBoundary scope="market-kline-test-page">
      <Suspense fallback={null}>
        <MarketKlinePage />
      </Suspense>
    </ErrorBoundary>
  )
}
