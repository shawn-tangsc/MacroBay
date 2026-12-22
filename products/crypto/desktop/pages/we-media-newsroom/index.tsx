import type { ReactElement } from 'react'

import { NewsroomPageEntry } from '@capabilities/we-media/ui'
import { ErrorBoundary } from '@platform/ui/components/error-boundary'

/** 巳蛇 · 新闻编辑部（隐藏页，路由级）：首页十二生肖图点巳蛇节点打开；不进左侧主菜单。 */
export default function WeMediaNewsroomPage(): ReactElement {
  return (
    <ErrorBoundary scope="we-media-newsroom-page">
      <NewsroomPageEntry />
    </ErrorBoundary>
  )
}
