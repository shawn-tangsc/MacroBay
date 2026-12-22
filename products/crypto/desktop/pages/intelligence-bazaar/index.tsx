import type { ReactElement } from 'react'

import { BazaarPageEntry } from '@capabilities/intelligence/ui'
import { ErrorBoundary } from '@platform/ui/components/error-boundary'

/** 申猴 · 情报黑市静态页（路由级）：只做全屏壳，内容与殿里抽屉同一份。 */
export default function IntelligenceBazaarPage(): ReactElement {
  return (
    <ErrorBoundary scope="intelligence-bazaar-page">
      <BazaarPageEntry />
    </ErrorBoundary>
  )
}
