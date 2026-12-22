import type { ReactElement } from 'react'

import { PortfolioPage } from '@capabilities/retrospect/ui'
import { ErrorBoundary } from '@platform/ui/components/error-boundary'

/** 午马 · 持仓复盘隐藏页（N49，路由级）：只做全屏壳，内容与驾驶舱抽屉同一份。 */
export default function RetrospectCockpitPage(): ReactElement {
  return (
    <ErrorBoundary scope="retrospect-cockpit-page">
      <PortfolioPage />
    </ErrorBoundary>
  )
}
