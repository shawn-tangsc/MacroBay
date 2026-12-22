import { useEffect, useRef, useState } from 'react'
import { usePageVisibilityPaused } from '@platform/ui/shell/PageActivationContext'

import { createAgentHallFeed, type AgentHallFeedPorts, type AgentHallFeedState } from './agentHallFeed'

/**
 * 殿的增量读在 React 里的那一层薄壳：**时序全在 `workLogFeed`**，这里只负责订阅与卸载。
 * 端口（读口 + 事件订阅）由调用方给——渲染层不认识 IPC，S4 的页面装配再把真端口接进来。
 */
export function useAgentHallFeed(input: Readonly<{
  ports: AgentHallFeedPorts
  limit?: number
  /** 殿首屏：每个主代理人最近一条必须在首页（用户 2026-12-14）。 */
  homeSentinels?: boolean
  /** 殿自己在画面上吗（右栏被折起/滚出时 false）。默认 true。 */
  visible?: boolean
}>): AgentHallFeedState & Readonly<{ retry: () => void; loadOlder: () => void }> {
  /**
   * **看不见就不订阅**（12-11 用户报卡）：殿挂在情报页时，哪怕抽屉关着、页签被遮住，
   * 它原来也一直订阅并「每条事件拉一次」。不可见期间停订阅，重新可见时再 start 并补一次。
   */
  const paused = usePageVisibilityPaused() || input.visible === false
  const [state, setState] = useState<AgentHallFeedState>({
    items: [], cursor: null, status: 'idle', unreadable: false, pendingNewRecords: 0, cursorReset: false, activity: null,
    hasMore: false, olderCursor: null, loadingOlder: false
  })
  const feedRef = useRef<ReturnType<typeof createAgentHallFeed> | undefined>(undefined)

  useEffect(() => {
    if (paused) return undefined
    const feed = createAgentHallFeed({
      ports: input.ports,
      limit: input.limit,
      ...(input.homeSentinels === true ? { homeSentinels: true } : {}),
      onChange: setState
    })
    feedRef.current = feed
    void feed.start()
    return () => {
      feed.stop()
      feedRef.current = undefined
    }
  }, [input.ports, input.limit, input.homeSentinels, paused])

  return {
    ...state,
    retry: () => { void feedRef.current?.retry() },
    loadOlder: () => { void feedRef.current?.loadOlder() }
  }
}
