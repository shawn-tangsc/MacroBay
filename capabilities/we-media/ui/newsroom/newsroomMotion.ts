import { useEffect, useState } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

/**
 * 读者是否开启「减少动效」。静态阶段作为可访问性必须项：
 * 开启后 JS 动画（11 棒轮播、打字、粒子 rAF、工位轮换）停止；CSS 动画/过渡由样式表同媒体查询停掉。
 */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function initialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(initialReducedMotion)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia(REDUCED_MOTION_QUERY)
    const onChange = (): void => { setReduced(query.matches) }
    setReduced(query.matches)
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange)
      return () => { query.removeEventListener('change', onChange) }
    }
    if (typeof query.addListener === 'function') {
      query.addListener(onChange)
      return () => { query.removeListener(onChange) }
    }
    return undefined
  }, [])
  return reduced
}

/**
 * 本屏是否处于前台可见：页面被隐藏的页签、或窗口最小化/后台时停计时、rAF 与 CSS 动画。
 * 回到可见时由页面读口重读一次（组件只观察 active 变化）。
 */
export function useNewsroomActive(): boolean {
  const pageActive = usePageActive()
  const [documentVisible, setDocumentVisible] = useState((): boolean =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const sync = (): void => { setDocumentVisible(document.visibilityState !== 'hidden') }
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => { document.removeEventListener('visibilitychange', sync) }
  }, [])
  return pageActive && documentVisible
}
