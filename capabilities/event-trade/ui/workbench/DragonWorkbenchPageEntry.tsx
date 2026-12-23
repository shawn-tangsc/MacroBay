import type { ReactElement } from 'react'

import { DragonWorkbenchStaticView } from './DragonWorkbenchStaticView'

/**
 * 辰龙工作台隐藏页入口：由首页十二生肖殿辰龙节点打开。
 * 第一阶段是静态版式（设计稿示例内容占位，不接读口）；后续逐块接真实读口与状态。
 */
export function DragonWorkbenchPageEntry(): ReactElement {
  return <DragonWorkbenchStaticView />
}
