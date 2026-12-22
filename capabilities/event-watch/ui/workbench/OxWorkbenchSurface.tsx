import type { ReactElement } from 'react'

import { Drawer } from '@platform/ui/components/drawer'

import { OxWorkbenchScreen } from './OxWorkbenchScreen'
import { useOxWorkbenchResolveText } from './oxWorkbenchTextRuntime'

export type OxWorkbenchSurfaceProps = Readonly<{ onClose: () => void; returnFocusTo?: HTMLElement | null }>

/**
 * 殿里点丑牛头像打开的「丑牛 · 事件工作台」：平台 Drawer 的 full 档、modal，标题/关闭/遮罩/焦点归平台；
 * 正文与页签页共用同一份 OxWorkbenchScreen。
 */
export function OxWorkbenchSurface(props: OxWorkbenchSurfaceProps): ReactElement {
  const resolveText = useOxWorkbenchResolveText()
  return (
    <Drawer
      open
      mode="modal"
      size="full"
      contentPadding="flush"
      bodyClassName="ox-wb-drawer-body"
      titleKey="oxWorkbench.title"
      resolveText={resolveText}
      onClose={props.onClose}
    >
      <OxWorkbenchScreen />
    </Drawer>
  )
}
