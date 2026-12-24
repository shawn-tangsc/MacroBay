import { useEffect, useRef } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

/**
 * 兜底轮询：**只在页面真的在眼前时跑**。
 *
 * 两道闸，缺一不可：
 * - `document.visibilityState`：整个窗口切到后台时停表（原有行为）；
 * - `usePageActive()`：窗口在前台、但这一页是被隐藏的页签时也停表
 *   （工作区的页签激活过后常驻挂载，只有活动的那一个在看；首次激活前不挂载；隐藏页空转就是白造垃圾）。
 *
 * 它仍是兜底不是主路径——采集写库会发 `intelligence.dataChanged`，信号正常时这条定时器只是空转。
 * 留在活动页签上时上限仍是各处自传的 5 分钟。
 *
 * 从隐藏切回活动：先**补一次**，别让读数停在切走前；首帧挂载不补（挂载时页面自己会读一次）。
 */
export function useVisibleInterval(intervalMs: number, onTick: () => void): void {
  const latest = useRef(onTick)
  useEffect(() => { latest.current = onTick })
  const pageActive = usePageActive()
  /** 上一次是因为「页签被隐藏」停的表（而不是因为窗口切后台）。 */
  const pausedByPage = useRef(false)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined
    if (!pageActive) {
      pausedByPage.current = true
      return undefined
    }
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = (): void => {
      if (timer === undefined) return
      clearInterval(timer)
      timer = undefined
    }
    const start = (): void => {
      if (timer !== undefined) return
      timer = setInterval(() => { latest.current() }, intervalMs)
    }
    const sync = (): void => {
      if (document.visibilityState === 'visible') start()
      else stop()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    if (pausedByPage.current) {
      pausedByPage.current = false
      latest.current()
    }
    return () => {
      stop()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [intervalMs, pageActive])
}
