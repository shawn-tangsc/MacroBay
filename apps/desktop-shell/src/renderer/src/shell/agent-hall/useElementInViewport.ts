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
  rootMargin = '200px',
  /** 跳变去抖：在边界附近来回滚 10px 不该引发一次 stop + 一次 start。 */
  settleMs = 250,
  /** 初始是否视为可见。旧调用方沿用 true；需要等观察器真正报告才触发的调用方传 false。 */
  initialInView = true
): boolean {
  const [inView, setInView] = useState(initialInView)

  useEffect(() => {
    const element = ref.current
    if (element === null || typeof IntersectionObserver !== 'function') {
      setInView(true)
      return undefined
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        const next = entries.some((entry) => entry.isIntersecting)
        // 去抖：边界附近来回滚不翻状态；只认「稳住了一段」的跳变。
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(() => { setInView(next) }, settleMs)
      },
      { rootMargin }
    )
    observer.observe(element)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      observer.disconnect()
    }
  }, [ref, rootMargin])

  return inView
}
