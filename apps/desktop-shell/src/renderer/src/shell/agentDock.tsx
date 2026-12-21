import { useEffect, useRef, useState } from 'react'

import type { ReactElement } from 'react'

import chiefAvatarUrl from '@avatars/chief-avatar.jpg?url'
import { AgentDockHost, AGENT_DOCK_GLOBAL_PRODUCT_ID, registerAgentDockContent } from '@platform/ui/components/agent-dock'

import { createNotificationCenterSource } from './notifications/notificationCenterSource'
import type { PlatformText } from '../i18n/platformText'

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
 * - **点开 = 现有那个 DSH 抽屉**：只发一条 `app-shell:dsh-drawer` 事件（`DshDrawerHost` 在听），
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
  /** 未开态的读屏名（句子由壳层文案表给，组件只收键与解析器）。 */
  label: string
  /** 未开态的文案键，与 `label` 配套：注册口收的是键，不是句子。 */
  labelKey: string
  /** 启动中 / 已开 / 失败三态的读屏文案（来自 platformText.agentDock.status）。 */
  statusLabels: PlatformText['agentDock']['status']
}>

type AgentDockPhase = 'idle' | 'starting' | 'open' | 'failed'

/** 主进程状态查询的轮询间隔（starting 期间；直到 open/failed/idle）。 */
const AGENT_DOCK_STATUS_POLL_MS = 500
/** starting 的最长等待：超过就落到失败态（可重试），不一直转圈。 */
const AGENT_DOCK_STARTING_TIMEOUT_MS = 30_000

/**
 * 壳层自己注册、自己渲染的那颗全局浮钮。
 *
 * 注册发生在**装配时**（语言变了就重注册一次，键的解析跟着走），不是某页挂载时——
 * 换页不该让它闪一下或者卸载。
 */
export function ShellAgentDock({ label, labelKey, statusLabels }: ShellAgentDockProps): ReactElement {
  const narrow = useNarrowViewport()
  const activityToken = useNewActivityToken()
  const [phase, setPhase] = useState<AgentDockPhase>('idle')
  /** 本组件发起的打开/重试还没回来：这期间显示启动中，并且不重复触发。 */
  const pending = useRef(false)

  useEffect(() => {
    let alive = true
    const sync = (): void => {
      if (pending.current) return
      const agentWindow = window.platform?.agentWindow
      if (agentWindow === undefined) return
      void agentWindow.status()
        .then((result) => {
          if (!alive || pending.current) return
          setPhase(result.status)
        })
        // 读不到状态就保持当前态：不把「读不到」当成「没开」。
        .catch(() => undefined)
    }
    sync()
    // 独立窗口被关掉时主窗重新获得焦点：借这次 focus 把状态同步回未开。
    // 已知限制：preload 只有问答式 status，没有变更订阅；若窗口在后台崩溃且主窗一直有焦点，
    // 浮钮会停在「已开」，直到下一次主窗聚焦或点击后由返回状态纠正。
    window.addEventListener('focus', sync)
    return () => {
      alive = false
      window.removeEventListener('focus', sync)
    }
  }, [])

  /**
   * `starting` 不是终态：主进程可能正在起 DSH 或加载窗口，状态会随后变成 open/failed/idle。
   * preload 没有变更订阅，所以这里定时问一次 status()；本次点击的 open() 未返回时保持现有
   * pending 语义（不并发查），open() 返回后 phase 变化，effect 清理定时器。
   */
  useEffect(() => {
    if (phase !== 'starting') return undefined
    let alive = true
    let inFlight = false
    const poll = (): void => {
      if (!alive || inFlight || pending.current) return
      const agentWindow = window.platform?.agentWindow
      if (agentWindow === undefined) return
      inFlight = true
      void agentWindow.status()
        .then((result) => {
          if (!alive || pending.current) return
          setPhase((current) => (current === result.status ? current : result.status))
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false
        })
    }
    const interval = setInterval(poll, AGENT_DOCK_STATUS_POLL_MS)
    const timeout = setTimeout(() => {
      if (!alive || pending.current) return
      setPhase((current) => (current === 'starting' ? 'failed' : current))
    }, AGENT_DOCK_STARTING_TIMEOUT_MS)
    return () => {
      alive = false
      clearInterval(interval)
      clearTimeout(timeout)
    }
  }, [phase])

  const stateKey = phase === 'starting'
    ? 'agentDock.status.starting'
    : phase === 'open'
      ? 'agentDock.status.open'
      : phase === 'failed'
        ? 'agentDock.status.failed'
        : labelKey
  const stateText = phase === 'starting'
    ? statusLabels.starting
    : phase === 'open'
      ? statusLabels.open
      : phase === 'failed'
        ? statusLabels.failed
        : label

  useEffect(() => registerAgentDockContent({
    productId: AGENT_DOCK_GLOBAL_PRODUCT_ID,
    labelKey: stateKey,
    resolveText: (key) => (key === stateKey ? stateText : ''),
    status: phase,
    // 头像：DSH 里主 Bot「小道童一卦」那一张（仓库里只有一份，不复制）。
    icon: <img alt="" draggable={false} src={chiefAvatarUrl} />,
    // 点开＝独立 Agent 窗口；已开则控制器只聚焦，不新建；失败则重试。
    onActivate: () => {
      if (pending.current) return
      const agentWindow = window.platform?.agentWindow
      if (agentWindow === undefined) return
      if (phase === 'open') {
        void agentWindow.open()
          .then((result) => setPhase(result.status))
          .catch(() => setPhase('failed'))
        return
      }
      const call = phase === 'failed' ? agentWindow.retry() : agentWindow.open()
      pending.current = true
      setPhase('starting')
      void call
        .then((result) => {
          pending.current = false
          setPhase(result.status)
        })
        .catch(() => {
          pending.current = false
          setPhase('failed')
        })
    }
  }), [stateKey, stateText, phase])

  return <AgentDockHost activeProductId={AGENT_DOCK_GLOBAL_PRODUCT_ID} activityToken={activityToken} compact={narrow} />
}
