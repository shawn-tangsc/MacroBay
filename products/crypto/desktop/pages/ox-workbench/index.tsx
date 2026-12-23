import type { ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'

import { OxWorkbenchHost } from './OxWorkbenchHost'

/** 丑牛 · 事件工作台（隐藏页，路由级）：与殿里 full 抽屉共用同一份内容；钟表点开看板同款关键指标抽屉。 */
export default function OxWorkbenchPage(): ReactElement {
  return (
    <ErrorBoundary scope="ox-workbench-page">
      <OxWorkbenchHost />
    </ErrorBoundary>
  )
}
