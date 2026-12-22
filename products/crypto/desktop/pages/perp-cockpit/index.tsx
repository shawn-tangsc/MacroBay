import type { ReactElement } from 'react'

import { DogDetailPage } from '@capabilities/derivatives/ui'
import { ErrorBoundary } from '@platform/ui/components/error-boundary'

/** 戌狗 · 合约驾驶舱详情页（路由级）：只做全屏壳，内容与抽屉同一份。 */
export default function PerpCockpitPage(): ReactElement {
  return (
    <ErrorBoundary scope="perp-cockpit-page">
      <DogDetailPage />
    </ErrorBoundary>
  )
}
