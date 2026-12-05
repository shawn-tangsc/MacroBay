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

  const close = useCallback(() => setOpen(false), [])

  return <BypassEmbedDrawer language={language} open={open} onClose={close} />
}
