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

/**
 * 抽屉自己那两套手势（右缘拖、两指横滑）什么时候**让路**。
 *
 * **这里问的是两个不同的问题，别合成一个布尔**——今天这类 bug 的共同点就是把它俩混成一个：
 *
 * 1. **自绘层之间谁在上**：只有一条规则「后开在上」，所以只能读槽位——`agentSlot === 'below'`
 *    就是「有自绘层压着我」，让路。**不能写成「详情开着没有」**：那判的是「有没有别层」而不是
 *    「谁在我上面」，反序（抽屉在上）时也会把手势关掉。今天反序在真机上不可达（把手在 `inert`
 *    子树里），所以不炸；哪天把手那层的 `inert` 一动，就成了「抽屉在上却拖不动」。
 *    `aboveLayerOpen` 还得单独带上：槽位记的是**先后**，那层关掉之后计数仍停在上槽。
 * 2. **窗口级模态**（时间线 / 设置 / 图表事件详情 / 底部聊天框）：它们**不在槽位体系里**——z 走
 *    平台那一套、遮罩归平台，所以这一半只能按「开着没有」算。列成布尔是对的，别去套槽位。
 */
export function sideLayersCoverDrawer(input: Readonly<{
  /** 抽屉自己的槽位：`below` ＝ 有自绘层后开、压在它上面。 */
  agentSlot: SideLayerSlot
  /** 压在上面那个自绘层真的开着没有（今天只有分析详情能压上来）。 */
  aboveLayerOpen: boolean
  /** 窗口级模态开着没有（不在槽位体系里）：时间线 / 设置 / 事件详情 / 聊天框。 */
  windowModalOpen: boolean
}>): boolean {
  return input.windowModalOpen || (input.aboveLayerOpen && input.agentSlot === 'below')
}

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
