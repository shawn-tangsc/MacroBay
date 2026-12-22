import { useEffect, useState } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

/**
 * 读者是否开启「减少动效」：开启后 CSS 动画停（样式表同媒体查询），粒子网只画一帧、头像特征动画回静止。
 */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export function useOxWorkbenchReducedMotion(): boolean {
  const [reduced, setReduced] = useState((): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(REDUCED_MOTION_QUERY).matches
  })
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

/** 本屏是否可见：页签不活跃或窗口最小化/后台时停一切动效。 */
export function useOxWorkbenchActive(): boolean {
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
