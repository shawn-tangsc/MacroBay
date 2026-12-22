import { useEffect, useState } from 'react'

/**
 * 读者是否开启「减少动效」：开启后 JS 动画（情报条轮播、打字机、粒子 rAF）全部停止，
 * CSS 动画/过渡由 `@media (prefers-reduced-motion: reduce)` 停掉；时钟与空闲态照常。
 */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

type MotionHost = Readonly<{ matchMedia?: (query: string) => MediaQueryList }>

function motionHost(): MotionHost {
  return globalThis as unknown as MotionHost
}

function initialReducedMotion(): boolean {
  const matchMedia = motionHost().matchMedia
  if (typeof matchMedia !== 'function') return false
  return matchMedia(REDUCED_MOTION_QUERY).matches
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(initialReducedMotion)
  useEffect(() => {
    const matchMedia = motionHost().matchMedia
    if (typeof matchMedia !== 'function') return undefined
    const query = matchMedia(REDUCED_MOTION_QUERY)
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

/** 页面可见性：隐藏时暂停轮播/打字机/粒子循环；恢复时继续（监听随卸载清理）。 */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  )
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onChange = (): void => { setVisible(document.visibilityState !== 'hidden') }
    setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', onChange)
    return () => { document.removeEventListener('visibilitychange', onChange) }
  }, [])
  return visible
}
