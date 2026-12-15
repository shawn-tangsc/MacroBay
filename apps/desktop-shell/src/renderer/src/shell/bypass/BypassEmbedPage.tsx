import { useEffect, useSyncExternalStore } from 'react'

import type { ReactElement } from 'react'

import { Button } from 'antd'
import { platformText } from '../../i18n/platformText'
import { BypassEmbedSurface } from './BypassEmbedSurface'
import { BYPASS_DRAWER_EVENT } from './bypassEmbedEvents'
import {
  claimBypassEmbedHost, getBypassEmbedHostOwner, isBypassEmbedDrawerRequested, releaseBypassEmbedHost,
  subscribeBypassEmbedHostOwner
} from './bypassEmbedOwnership'

import type { AppLanguage } from '@platform/settings/schema/appSettings'

import './bypassEmbedPage.css'

/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 「AI（直连）」页的壳：**什么都不画**，只做三件事——把这块矩形报给主进程、跟着窗口变化更新、
 * 离开页面时摘掉视图。真正的界面是 DSH 自己的 web 页面，由主进程用 `WebContentsView` 挂上去。
 *
 * 可逆：本组件只在**被渲染时**才调 `attach`；不点这个菜单就没有这一页，也就没有进程与视图。
 *
 * 与看板抽屉的关系（2026-12-05）：同一份视图同一时刻只能挂在一块矩形里，所以谁能用由
 * `bypassEmbedOwnership` 裁决——抽屉优先。抽屉拿着时这一页显示占位，并给一个「取回到页签」
 * 的出口；抽屉关掉后自动接回来。
 *
 * 失败时这一块显示「不可用 + 原因 + 重试」（在 `BypassEmbedSurface` 里），其它页面照常——绝不整窗白屏。
 */

export function BypassEmbedPage({ language }: Readonly<{ language: AppLanguage }>): ReactElement {
  const owner = useSyncExternalStore(subscribeBypassEmbedHostOwner, getBypassEmbedHostOwner, getBypassEmbedHostOwner)
  const drawerRequested = useSyncExternalStore(
    subscribeBypassEmbedHostOwner, isBypassEmbedDrawerRequested, isBypassEmbedDrawerRequested
  )

  // 抽屉一开着（还没抢到持有权的那几帧也算），页签就不认领、不挂 Surface——
  // 它一旦挂上就会发矩形（含 0×0），把抽屉的视图藏掉。
  useEffect(() => {
    if (owner === null && !drawerRequested) claimBypassEmbedHost('tab')
  }, [owner, drawerRequested])

  // 卸载才交还。先看是不是自己拿着——抽屉拿着时去 detach，会把抽屉的视图一起摘掉。
  useEffect(() => () => {
    if (getBypassEmbedHostOwner() !== 'tab') return
    releaseBypassEmbedHost('tab')
    void window.platform.bypassEmbed.detach()
  }, [])

  if (owner === 'drawer' || drawerRequested) {
    return (
      <div className="bypass-embed-page bypass-embed-page--elsewhere" data-bypass-embed="elsewhere">
        <p className="bypass-embed-page__note">{platformText[language].bypass.inDrawer}</p>
        <Button
          onClick={() => {
            window.dispatchEvent(new CustomEvent(BYPASS_DRAWER_EVENT, { detail: { open: false } }))
          }}
        >
          {platformText[language].bypass.takeBack}
        </Button>
      </div>
    )
  }

  return (
    <div className="bypass-embed-page" data-bypass-embed="page">
      <BypassEmbedSurface className="bypass-embed-page__surface" hosting={owner === 'tab'} language={language} owner="tab" />
    </div>
  )
}
