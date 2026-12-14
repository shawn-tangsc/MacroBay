/**
 * 「现在有我们自己的 DOM 浮层压在内容区上面吗」——壳层读它决定要不要让开原生子视图。
 *
 * ## 为什么需要这一层（2026-12-14 用户真机）
 *
 * 内嵌 DSH 那一块是 `WebContentsView`，是窗口的**原生子视图**，永远画在窗口 DOM 之上。
 * 通知面板一开，读者只看到它顶上露一条，下面整块被 AI 视图盖着——DOM 的抽屉/弹层压不住原生视图，
 * 这是坐标之外的另一个事实（`rect attach x=52 y=73 1676x951` 是对的，位置没错）。
 *
 * ## 为什么是「计数」而不是三个布尔
 *
 * 同一时刻可能两层都在：通知面板里点了确认框、右键菜单里开了设置抽屉。任何一层还开着都算遮住，
 * 全部关掉才允许视图回来。所以登记一层加一、注销减一，**只看有没有人登记**，不猜谁挡住了谁。
 *
 * ## 为什么登记放在**共用组件**里，不是各个调用点
 *
 * 抽屉、弹窗、确认框、右键菜单、气泡是平台共用的五件。在组件里登记一次，就覆盖了所有调用点
 * （通知面板、设置抽屉、频道弹窗…），也不会出现「新加一个抽屉忘了登记」——
 * 那正是「一个事实一个来源」和「每人各写一份」的区别。
 *
 * ## 气泡为什么只在「钉住」时登记（规格没覆盖，我按这个处理，可否决）
 *
 * 气泡悬停就开、移开就关，读者只是扫一眼说明。挂在悬停上，读者在 AI 页上碰一下说明，
 * 整块视图就会闪一下再回来——那是拿一个新的抖动换掉一个旧的遮挡。所以只把**点住钉牢**的
 * 那一种（组件自己的契约：钉住是为了边看边对照）算作遮挡。要改成悬停也算，改
 * `platform/ui/components/popover/Popover.tsx` 里那一处登记条件即可。
 */

import { useEffect } from 'react'

type Listener = () => void

const open = new Set<string>()
const listeners = new Set<Listener>()

let snapshot = 0

function publish(): void {
  snapshot = open.size
  for (const listener of listeners) listener()
}

/**
 * 登记一层浮层，返回注销函数。同一个 id 重复登记只算一次（用例 StrictMode 双挂载不会翻倍）；
 * 注销只删自己那一格，不会替别人清理。
 */
export function registerOverlayOcclusion(id: string): () => void {
  if (!open.has(id)) {
    open.add(id)
    publish()
  }
  return () => {
    if (!open.delete(id)) return
    publish()
  }
}

/** 当前有几层。`useSyncExternalStore` 的快照（数字是原始值，天然稳定，不会引起重渲染环）。 */
export function getOverlayOcclusionCount(): number {
  return snapshot
}

export function isOverlayOccluding(): boolean {
  return snapshot > 0
}

export function subscribeOverlayOcclusion(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 组件用的一条 effect：`active` 为真期间登记，变假或卸载时注销。
 *
 * `id` 必须是**每实例唯一**的（`useId()`），否则两个右键菜单同时开着会互相顶掉对方的登记。
 */
export function useOverlayOcclusion(id: string, active: boolean): void {
  useEffect(() => (active ? registerOverlayOcclusion(id) : undefined), [id, active])
}

/** 用例之间清空（模块级单例）。 */
export function resetOverlayOcclusionForTests(): void {
  open.clear()
  listeners.clear()
  snapshot = 0
}
