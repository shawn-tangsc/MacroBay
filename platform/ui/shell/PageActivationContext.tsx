import { createContext, useContext } from 'react'

/**
 * 「这一页现在是活动页签吗」（壳层给，产品页读）。
 *
 * 为什么需要它：工作区的页签**激活过后常驻挂载**，非活动的只是 `hidden`（切页不丢草稿）；
 * 首次激活前由 `WorkspacePageHost` 不挂载正文。激活过的隐藏页照样会随状态更新重渲染、
 * 照样跑轮询——用户开几个重页，后台就一直有空转的刷新。
 * 壳层把活动状态放这里，页面据此**停掉持续工作**（轮询、订阅触发的刷新、图表重绘），
 * 但不卸载、不清 state。
 *
 * 默认 `true`：不在页签体系里的渲染（弹窗、独立面板窗、用例）与以前完全一样，
 * 谁没挂 Provider 都不会被误暂停。
 */
const PageActivationContext = createContext(true)

export function PageActivationProvider(props: {
  active: boolean
  children: React.ReactNode
}): React.ReactElement {
  return <PageActivationContext.Provider value={props.active}>{props.children}</PageActivationContext.Provider>
}

/** 当前页签是否活动。`false` = 被隐藏但仍挂载的那一页。 */
export function usePageActive(): boolean {
  return useContext(PageActivationContext)
}

/** 反向读法，供「不可见就跳过」这类判据直接使用。 */
export function usePageVisibilityPaused(): boolean {
  return !useContext(PageActivationContext)
}
