import type { ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'

import { DragonWorkbenchPageEntry } from '@capabilities/event-trade/ui'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import '../intelligence/cryptoDashboard.css'

/** 辰龙 · 事件工作台（隐藏页，路由级）：首页生肖殿辰龙节点打开；不占左侧主菜单。 */
export default function DragonWorkbenchPage(): ReactElement {
  const resolveText = useProductTextKey()
  return (
    <ErrorBoundary scope="dragon-workbench-page">
      <DragonWorkbenchPageEntry resolveText={resolveText} />
    </ErrorBoundary>
  )
}
