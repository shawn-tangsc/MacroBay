import { useEffect, useState, type RefObject } from 'react'

/**
 * 「这一块离视口还有多远」（2026-12-10 滚动手感问题）。
 *
 * 用途只有一个：**屏外的图表先不要初始化**。`content-visibility: auto` 只让浏览器跳过屏外分块的
 * 布局与绘制，它**不会**阻止 React 的 effect —— 图表仍然会在挂载时 `echarts.init` 一遍、跑一次
 * 全量 `setOption`，滚动时这些屏外实例会被反复重排。
 *
 * 口径（既有约定，别另发明）：
 * - 提前 `marginPx`（默认 300）就算「到了附近」，滚近时不出现空白；
 * - 占位**同尺寸**：宿主容器的尺寸由 CSS（图框地板）给，所以不初始化时那块地方照样占着，滚动条不跳；
 * - **不用 `display: none`、不卸载**：这里只回答「该不该初始化」，DOM 与读屏结构原样在。
 *
 * 没有 `IntersectionObserver` 的环境（node 用例、老内核）返回 `true`：宁可多画一次，
 * 也不能让图在支持的浏览器之外永远不出现。
 */
export function useNearViewport(ref: RefObject<Element | null>, marginPx = 300): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return undefined }
    /**
     * 先用**同步量一次**定初始值：挂载时就远在屏外的那张卡不该 init（等 observer 回调要一帧，
     * 那一帧里实例已经建好了）。没有布局的环境（node 用例、离屏首帧）量出来是 0，
     * 按「近」处理——宁可多画一次，也不能让图永远不出现。
     */
    const rect = element.getBoundingClientRect()
    const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight
    setNear(rect.bottom > -marginPx && rect.top < viewportHeight + marginPx)
    const observer = new IntersectionObserver(
      entries => { for (const entry of entries) setNear(entry.isIntersecting) },
      { rootMargin: `${marginPx}px 0px` }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, marginPx])
  return near
}
