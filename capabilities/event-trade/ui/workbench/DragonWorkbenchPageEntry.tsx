import type { ReactElement } from 'react'

import { DragonWorkbenchStaticView, type DragonWorkbenchStaticViewProps } from './DragonWorkbenchStaticView'

/**
 * 辰龙工作台隐藏页入口：由首页十二生肖殿辰龙节点打开。
 * 当前为静态版式（设计稿示例内容占位）＋已接的现有宏观读口。
 */
export function DragonWorkbenchPageEntry(props: DragonWorkbenchStaticViewProps): ReactElement {
  return <DragonWorkbenchStaticView {...props} />
}
