import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { ReactElement } from 'react'

import chiefAvatarUrl from '@avatars/chief-avatar.jpg?url'
import { AgentDockHost, AGENT_DOCK_GLOBAL_PRODUCT_ID, registerAgentDockContent } from '@platform/ui/components/agent-dock'

import {
  isBypassEmbedDrawerRequested,
  subscribeBypassEmbedHostOwner
} from './bypass/bypassEmbedOwnership'
import { createNotificationCenterSource } from './notifications/notificationCenterSource'
import { BYPASS_DRAWER_EVENT } from './bypass/bypassEmbedEvents'

/**
 * Owner: apps/desktop-shell renderer / shell。
 *
 * 全局 Agent 浮钮的**壳层这一半**：注册内容、窄档判定、以及「由它自己打开的抽屉开着时让开」。
 * 单独成文件不是为了好看——`AppShellView` 有体积门禁，而这三件事都不属于「主窗视图的组装」。
 *
 * 用户 2026-12-06 的范围：「先做一个全局按钮，这个按钮是悬浮在整个应用右下角的，不管到哪个页面，
 * 这个按钮都在，点开就是现在打开的 dsh 的抽屉」。所以：
 *
 * - **每一页都在**：注册用的是整壳层那一份（`AGENT_DOCK_GLOBAL_PRODUCT_ID`），与当前页属于谁无关，
 *   设置页也在。不做「哪些页面不出现」的例外。
 * - **点开 = 现有那个 DSH 抽屉**：只发一条 `app-shell:bypass-drawer` 事件（`BypassDrawerHost` 在听），
 *   不新开任何面板、不改抽屉本身。
 * - **抽屉开着时让开**：那颗钮点开的东西已经整屏占着了，再露出一颗入口就是第二层。
 *   判定读的是同一条事件的 `open` 值，与监听方同源。
 */

/** 工作区的窄档上界（px）：窄档是**形态切换**（44px），不是把这颗钮缩小到看不见。 */
const NARROW_VIEWPORT_QUERY = '(max-width: 960px)'

function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(NARROW_VIEWPORT_QUERY).matches)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia(NARROW_VIEWPORT_QUERY)
    const onChange = (): void => setNarrow(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return narrow
}

/**
 * 抽屉开着没有：读**共享的那一份权威状态**，不自己数事件。
 *
 * 2026-12-06 真机（窄窗口）：钮不见了。原因是这里自己监听 `app-shell:bypass-drawer`，把
 * 「收到过一条带着不清的 detail」当成「抽屉还开着」——偶发的一条（比如没有 detail 的）就把它
 * 永久藏住。同一件事 `bypassEmbedOwnership` 已经有一份状态：抽屉在 effect 里
 * `requestBypassEmbedDrawer(open)` 登记，关闭键 / 遮罩 / Esc / 组件卸载都会撤销。所以订阅它。
 */
function useBypassDrawerOpen(): boolean {
  return useSyncExternalStore(subscribeBypassEmbedHostOwner, isBypassEmbedDrawerRequested)
}

/**
 * 「有新东西」的**边沿**：未读从 0 变成 > 0 时把 token +1，别的时候不动。
 *
 * 读的是通知中心那一份事实（`getUnreadState().unread` + `onChanged`）——角标、抽屉、这颗钮
 * 三处必须同源，否则会出现「抽屉 3 条、钮不浮」这种同屏两个判断。
 *
 * 为什么是边沿不是水平：未读一直 > 0 的期间反复触发，钮就会一直抖；规格是「同一次有新东西
 * 只浮一次」，而「归零后再升」才是新的一次。
 */
function useNewActivityToken(): number {
  const [token, setToken] = useState(0)
  const previous = useRef(0)

  useEffect(() => {
    const centre = createNotificationCenterSource()
    let alive = true
    const read = (): void => {
      void centre
        .unread()
        .then((state) => {
          if (!alive) return
          const unread = state.unread
          // 0 → >0 才是「有新东西」；>0 → 更多条不算新的一次（同一次未读期间只浮一次）。
          if (previous.current === 0 && unread > 0) setToken((current) => current + 1)
          previous.current = unread
        })
        // 读不到就什么都不做：不能把「读不到」当成「有新东西」，也不能当成「没有」。
        .catch(() => undefined)
    }
    read()
    const unsubscribe = centre.onChanged(() => read())
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  return token
}

export type ShellAgentDockProps = Readonly<{
  /** 这颗钮的读屏名（句子由壳层文案表给，组件只收键与解析器）。 */
  label: string
  /** 文案键，与 `label` 配套：注册口收的是键，不是句子。 */
  labelKey: string
}>

/**
 * 壳层自己注册、自己渲染的那颗全局浮钮。
 *
 * 注册发生在**装配时**（语言变了就重注册一次，键的解析跟着走），不是某页挂载时——
 * 换页不该让它闪一下或者卸载。
 */
export function ShellAgentDock({ label, labelKey }: ShellAgentDockProps): ReactElement {
  const narrow = useNarrowViewport()
  const drawerOpen = useBypassDrawerOpen()
  const activityToken = useNewActivityToken()

  useEffect(() => registerAgentDockContent({
    productId: AGENT_DOCK_GLOBAL_PRODUCT_ID,
    labelKey,
    resolveText: (key) => (key === labelKey ? label : ''),
    // 头像：DSH 里主 Bot「小道童一卦」那一张（仓库里只有一份，不复制）。
    icon: <img alt="" draggable={false} src={chiefAvatarUrl} />,
    // 点开＝现有那个 DSH 抽屉。抽屉怎么开归壳层，产品不参与。
    onActivate: () => window.dispatchEvent(new CustomEvent(BYPASS_DRAWER_EVENT, { detail: { open: true } }))
  }), [label, labelKey])

  return <AgentDockHost activeProductId={AGENT_DOCK_GLOBAL_PRODUCT_ID} activityToken={activityToken} compact={narrow} suppressed={drawerOpen} />
}
