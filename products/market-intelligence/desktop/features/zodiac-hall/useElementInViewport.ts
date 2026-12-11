import { useEffect, useState, type RefObject } from 'react'

/**
 * 元素是否在视口附近（提前 `rootMargin` 一段，滚到边上就开始工作）。
 *
 * **为什么殿需要它**：`PageActivationContext` 只说「这个页签是不是前台」——
 * 页签在前台、但殿在右栏被折起或滚出画面时，它照样会订阅并拉取。
 * 抽屉那条路另有自己的开关（抽屉开着时页签被算作不可见），两种形态都要覆盖。
 *
 * 取不到 IntersectionObserver（jsdom / 老环境）时**一律当作可见**：
 * 宁可多订阅，也不要在测试或旧环境里把殿停成一片空白。
 */
export function useElementInViewport(
  ref: RefObject<Element | null>,
  rootMargin = '200px'
): boolean {
  const [inView, setInView] = useState(true)

  useEffect(() => {
    const element = ref.current
    if (element === null || typeof IntersectionObserver !== 'function') {
      setInView(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        // 只要有交集就算「在」：滚出去就停、滚回来再开。
        setInView(entries.some((entry) => entry.isIntersecting))
      },
      { rootMargin }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, rootMargin])

  return inView
}
