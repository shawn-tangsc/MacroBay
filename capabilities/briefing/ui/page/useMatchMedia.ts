import { useEffect, useState } from 'react'

/**
 * 一条媒体查询现在成立不成立（用于「窄档要不要遮罩」这类**行为**差异）。
 *
 * 布局本身归 CSS，这里只回答「这一档现在是不是窄档」——样式断点与行为断点必须同一个数字，
 * 所以数字写在调用处、并与 CSS 里那条 `@media` 的值一致（用例读样式表比对）。
 *
 * 没有 `matchMedia`（测试环境、老运行时）时按 `false` 处理：那是「宽档」这一侧，窄档才有的
 * 遮罩因此不会凭空出现。
 */
export function useMatchMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query).matches
    : false)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const list = window.matchMedia(query)
    const update = (): void => setMatches(list.matches)
    update()
    // `addEventListener` 在旧 WebKit 上不存在，退回 `addListener`（Electron 里两种都见过）。
    if (typeof list.addEventListener === 'function') {
      list.addEventListener('change', update)
      return () => list.removeEventListener('change', update)
    }
    list.addListener(update)
    return () => list.removeListener(update)
  }, [query])
  return matches
}
