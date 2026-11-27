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
 * 抽屉自己那两套手势（右缘拖、两指横滑）什么时候**不接**：上面还压着一层时。
 *
 * 用户 2026-11-27 真机报的是「点详情正文，下面那层侧栏被关掉」。真因不在点击，在**手势**：
 * 详情开着、抽屉关着时，在详情上按一下往左拖（选字、拖链接带一点位移）或两指横滑一下，抽屉被
 * 拉出来；而它是**后开**的，槽位按「后开在上」翻到 `above`，新挂上来那块遮罩就压在详情上——
 * 下一次点详情正文，命中的是那块遮罩，它的 `onClick` 把抽屉关了。
 *
 * 所以门设在手势这一侧：这一下本来就不归抽屉管（它不是最上面那层）。层序那条规则不动，
 * 抽屉照旧是「后开在上」，只是不许靠一次误触把自己变成「后开」。
 */
export function sideLayersCoverDrawer(input: Readonly<{
  /** 底部聊天框：两个面互斥，横滑与起拖都不接（原口径）。 */
  chatSheet: boolean
  /** 分析详情开着：它挂在布局根上，是这一屏里唯一能压在抽屉之上的自绘层。 */
  detail: boolean
  timeline: boolean
  settings: boolean
  eventDetail: boolean
}>): boolean {
  return input.chatSheet || input.detail || input.timeline || input.settings || input.eventDetail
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
