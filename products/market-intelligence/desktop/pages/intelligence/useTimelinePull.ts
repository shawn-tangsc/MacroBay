import { useEffect, useRef, type RefObject } from 'react'

import { analysisTimelinePagingPolicy } from './analysisTimelinePaging'

/**
 * 时间轴的**滚动加载**：哨兵进入视口就再拉一页。
 *
 * 从 `MarketAnalysisTimeline.tsx` 抽出来，两个理由：那个文件顶在 500 行硬线上，而这一段是
 * 一个完整概念（观察哨兵 → 同帧只拉一次 → 自激循环可诊断），与页面的组合结构无关。
 *
 * 两条行为在这里定死（都是真机事故留下的）：
 * 1. **同帧只拉一次**（2026-12-10「有分析就卡」）：哨兵还在视口里时每次命中都会 `revealMore`，
 *    一帧内连中几次就连翻几页、连着渲染，日志里是 `Maximum update depth exceeded`。
 *    这里把闸门写进 ref：命中即关，下一帧再开。**不靠减少分析触发来降 CPU**——那是把症状让给用户。
 * 2. **频率诊断**：一秒内被触发太多次就打一次调用栈（只打一次），供下一回定位自激循环。
 *
 * 观察器只建一次、读到最新的 `revealMore` 走 ref：每拉一页重建观察器会漏掉刚好落在重建空档里的
 * 那一次进入，表现为「滚到底偶尔不加载」。
 */
export function useTimelinePull(input: Readonly<{
  /** 还能不能再拉（页面还有更多，且这一屏确实有行）。 */
  canPull: boolean
  /** 上一次「加载更多」还没回来。 */
  loading: boolean
  /** 真正去要下一页。 */
  revealMore: () => void
}>): Readonly<{ pullTarget: RefObject<HTMLDivElement | null>; requestPull: () => void }> {
  const pullTarget = useRef<HTMLDivElement>(null)
  const revealMoreRef = useRef(input.revealMore)
  revealMoreRef.current = input.revealMore
  const loadingRef = useRef(input.loading)
  loadingRef.current = input.loading

  const pullInFlight = useRef(false)
  const pullBurst = useRef({ windowStart: 0, count: 0, reported: false })

  const reportPullBurst = (): void => {
    const now = Date.now()
    const burst = pullBurst.current
    if (now - burst.windowStart > 1_000) { burst.windowStart = now; burst.count = 0; burst.reported = false }
    burst.count += 1
    if (burst.count <= 20 || burst.reported) return
    burst.reported = true
    console.log(JSON.stringify({
      marker: 'MI_TIMELINE_PULL_BURST', pullsInWindow: burst.count,
      stack: new Error('timeline-pull-burst').stack?.split('\n').slice(1, 12).join(' | ')
    }))
  }

  const requestPull = (): void => {
    if (pullInFlight.current) return
    // 上一次「加载更多」还没回来就不再要下一页：等它回来自然会把哨兵推下去。
    if (loadingRef.current) return
    pullInFlight.current = true
    reportPullBurst()
    revealMoreRef.current()
    // 下一帧再开闸：同一帧里的多次命中只算一次。（用 `window.setTimeout` 而不是全局 rAF：
    // 树上有守卫禁止无本地绑定的 `typeof requestAnimationFrame` 引用。）
    window.setTimeout(() => { pullInFlight.current = false }, 0)
  }

  useEffect(() => {
    const target = pullTarget.current
    // 下面那颗按钮是同一动作的键盘入口：没有观察器（或没有哨兵）时什么都没丢，只是按而不是滚到。
    if (!target || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) requestPull()
    }, { rootMargin: `0px 0px ${analysisTimelinePagingPolicy.loadAheadPx}px 0px` })
    observer.observe(target)
    return () => observer.disconnect()
  }, [input.canPull])

  return { pullTarget, requestPull }
}
