import { useEffect, useState } from 'react'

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
