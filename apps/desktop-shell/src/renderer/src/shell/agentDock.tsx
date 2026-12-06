import { useEffect, useState } from 'react'

import type { ReactElement } from 'react'

import chiefAvatarUrl from '@brand/chief-avatar.jpg?url'
import { AgentDockHost, AGENT_DOCK_GLOBAL_PRODUCT_ID, registerAgentDockContent } from '@platform/ui/components/agent-dock'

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

/** 抽屉开着没有：与 `BypassDrawerHost` 读同一条事件、同一个 `open` 语义。 */
function useBypassDrawerOpen(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onEvent = (event: Event): void => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail
      setOpen(detail?.open !== false)
    }
    window.addEventListener(BYPASS_DRAWER_EVENT, onEvent)
    return () => window.removeEventListener(BYPASS_DRAWER_EVENT, onEvent)
  }, [])
  return open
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

  useEffect(() => registerAgentDockContent({
    productId: AGENT_DOCK_GLOBAL_PRODUCT_ID,
    labelKey,
    resolveText: (key) => (key === labelKey ? label : ''),
    // 头像：DSH 里主 Bot「小道童一卦」那一张（仓库里只有一份，不复制）。
    icon: <img alt="" draggable={false} src={chiefAvatarUrl} />,
    // 点开＝现有那个 DSH 抽屉。抽屉怎么开归壳层，产品不参与。
    onActivate: () => window.dispatchEvent(new CustomEvent(BYPASS_DRAWER_EVENT, { detail: { open: true } }))
  }), [label, labelKey])

  return <AgentDockHost activeProductId={AGENT_DOCK_GLOBAL_PRODUCT_ID} compact={narrow} suppressed={drawerOpen} />
}
