/**
 * 「这次重读是不是后台重读」的纯判据（从产品 `useDataChangeRevision.ts` 随两支持仓 hook
 * 迁入；通用页面 hook 仍留产品）。首次挂载不算；`revision` 变了才算后台重读。
 *
 * 判定在 effect 里用，不在渲染里改 ref，避免 StrictMode 双渲染吃掉标记。
 */
export function trackQuietRevision(
  previous: { current: number | undefined },
  revision: number | undefined
): boolean {
  const quiet = previous.current !== undefined && previous.current !== revision
  previous.current = revision
  return quiet
}
