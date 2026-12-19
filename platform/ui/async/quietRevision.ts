/**
 * 「这次重读是不是后台重读」的纯判据（平台唯一一份）。
 *
 * `revision` 变了就是采集写了库：这次重读**不清空读数、不置 loading**，失败沿用上一次——
 * 与读者的「再试一次」不是一回事（那次要看得见重新问了）。首次挂载不算后台重读。
 *
 * 判定放进 effect 再用，不在渲染里改 ref：StrictMode 的双渲染会把标记吃掉。
 */
export function trackQuietRevision(
  previous: { current: number | undefined },
  revision: number | undefined
): boolean {
  const quiet = previous.current !== undefined && previous.current !== revision
  previous.current = revision
  return quiet
}
