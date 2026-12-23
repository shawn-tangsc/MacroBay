import type { ReactElement } from 'react'

import { OxWorkbenchScreen } from './OxWorkbenchScreen'

/** 丑牛 · 事件工作台（隐藏页，路由级）：首页十二生肖图点丑牛节点打开；内容与殿里 full 抽屉同一份。 */
export function OxWorkbenchPageEntry(props: Readonly<{ onOpenClock?: () => void }>): ReactElement {
  return <OxWorkbenchScreen {...(props.onOpenClock === undefined ? {} : { onOpenClock: props.onOpenClock })} />
}
