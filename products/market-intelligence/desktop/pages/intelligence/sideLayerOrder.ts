import { useCallback, useRef } from 'react'

/**
 * 一屏里两个自绘层（「AI 分析与舆情」抽屉、分析详情）谁在上面。
 *
 * **只有一条规则：后开在上**（用户 2026-11-27）。详情是从抽屉里点开的，所以那条路上详情在上；
 * 反过来（详情开着时再开抽屉）就是抽屉在上——不写第二套判断。
 *
 * 为什么不写死一个「详情更高」的 z：两个层会互相点开，写死任何一个方向，另一条路上就有一层被
 * 压暗、点不动——2026-11-27 真机就是先开抽屉、再开详情时详情被抽屉的遮罩盖住。
 *
 * 槽位是 `above` / `below`，具体数字由样式表一处算出（`--mi-layer-base`），这里只决定次序。
 */
export type SideLayerSlot = 'above' | 'below'

export type SideLayerOrder = Readonly<{
  /** 抽屉开了（每一次开都算一次「后开」，含拖动与两指横滑）。 */
  agentOpened: () => void
  /** 详情开了（时间线那一行、结论卡那颗按钮都走这里）。 */
  detailOpened: () => void
  agentSlot: SideLayerSlot
  detailSlot: SideLayerSlot
}>

export function useSideLayerOrder(): SideLayerOrder {
  // 单调计数器而不是 `Date.now()`：同一毫秒内连开两层也要分得出先后。
  const clock = useRef(0)
  const agentAt = useRef(0)
  const detailAt = useRef(0)
  const agentOpened = useCallback(() => { agentAt.current = ++clock.current }, [])
  const detailOpened = useCallback(() => { detailAt.current = ++clock.current }, [])
  return {
    agentOpened,
    detailOpened,
    // 每次「开」都会让组件重渲染（开合本身就是 state），所以这里读 ref 拿到的是最新次序。
    agentSlot: agentAt.current > detailAt.current ? 'above' : 'below',
    detailSlot: detailAt.current > agentAt.current ? 'above' : 'below'
  }
}
