import { useEffect, useRef, useState } from 'react'

import { createWorkLogFeed, type WorkLogFeedPorts, type WorkLogFeedState } from './workLogFeed'

/**
 * 殿的增量读在 React 里的那一层薄壳：**时序全在 `workLogFeed`**，这里只负责订阅与卸载。
 * 端口（读口 + 事件订阅）由调用方给——渲染层不认识 IPC，S4 的页面装配再把真端口接进来。
 */
export function useWorkLogFeed(input: Readonly<{ ports: WorkLogFeedPorts; limit?: number }>): WorkLogFeedState & Readonly<{ retry: () => void }> {
  const [state, setState] = useState<WorkLogFeedState>({
    items: [], cursor: null, status: 'idle', unreadable: false, pendingNewRecords: 0, cursorReset: false, activity: null
  })
  const feedRef = useRef<ReturnType<typeof createWorkLogFeed> | undefined>(undefined)

  useEffect(() => {
    const feed = createWorkLogFeed({ ports: input.ports, limit: input.limit, onChange: setState })
    feedRef.current = feed
    void feed.start()
    return () => {
      feed.stop()
      feedRef.current = undefined
    }
  }, [input.ports, input.limit])

  return { ...state, retry: () => { void feedRef.current?.retry() } }
}
