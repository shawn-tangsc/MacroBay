import { useCallback, useEffect, useState } from 'react'

import type { ReactElement } from 'react'

import { BypassEmbedDrawer } from './BypassEmbedDrawer'
import { BYPASS_DRAWER_EVENT } from './bypassEmbedEvents'

import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 抽屉的**开关状态**归这里：它听一条 `app-shell:bypass-drawer` 事件（产品侧发、壳层收），
 * 把 `<BypassEmbedDrawer>` 挂到壳层上。
 *
 * 为什么单开一个组件、而不是把状态写进 `AppShellView`：那会把壳层入口文件继续撑大（它有体积门禁），
 * 而「谁在听这条事件、抽屉怎么开合」本来就是一块独立职责，放在一起只是因为它先被写在那儿。
 */
export function BypassDrawerHost({ language }: Readonly<{ language: AppLanguage }>): ReactElement {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onBypassDrawer = (event: Event): void => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail
      setOpen(detail?.open !== false)
    }
    window.addEventListener(BYPASS_DRAWER_EVENT, onBypassDrawer)
    return () => window.removeEventListener(BYPASS_DRAWER_EVENT, onBypassDrawer)
  }, [])

  /**
   * 关闭**必须也发一次事件**：`app-shell:bypass-drawer` 这条信号现在有两个消费方——这个宿主
   * 与全局浮钮（浮钮靠它决定让不让开）。只在本地 `setOpen(false)`，浮钮就永远停在「抽屉还开着」，
   * 关一次之后那颗钮再也不回来（2026-12-06 真机）。一处信号、两个读者，别让第二个去猜。
   *
   * 三条关闭路径（关闭键、点遮罩、Esc）都汇到这一个 `close`，所以在这里发一次就够。
   */
  const close = useCallback(() => {
    setOpen(false)
    window.dispatchEvent(new CustomEvent(BYPASS_DRAWER_EVENT, { detail: { open: false } }))
  }, [])

  return <BypassEmbedDrawer language={language} open={open} onClose={close} />
}
