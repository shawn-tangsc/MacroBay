/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 「那一块原生视图现在归谁」——页签（`tab`）还是看板抽屉（`drawer`）。
 *
 * ## 为什么需要这一层
 *
 * 原生 `WebContentsView` 同一时刻只能挂在一个宿主矩形里（主进程只有一份 view、五个通道）。
 * 两个宿主如果各自 attach/setBounds，会互相抢：后报的那个把前一个挤走，而挤走是不报错的
 * ——用户看到的是「这一页忽然空了」。
 *
 * ## 为什么裁决放在渲染层、不新增 IPC
 *
 * 两个宿主都在**同一个渲染进程**里，主进程要的只是「按最后一次 `setBounds` 摆 + `setVisible`」，
 * 它不需要知道持有者是谁。加一条 IPC 只会多一份要同步的状态。
 * 例外：将来若要在**第二个窗口**里承载这块视图，就必须升到主进程裁决——那时再加，并在注释写清原因。
 *
 * ## 规则（打包线 2026-12-05 建议、Chief 拍）
 *
 * - `drawer` 可以**抢占**：它是盖住整窗的浮层，用户点开它就是要看它；
 * - `tab` 只能在**没人持有**时拿回，不许抢抽屉；
 * - 释放只释放自己的，不替别人清理（否则关页签会把抽屉的视图一起摘掉）。
 */

export type BypassEmbedHostOwner = 'tab' | 'drawer'

let current: BypassEmbedHostOwner | null = null
/**
 * 抽屉「要开」这件事本身，先于它抢到持有权登记。
 *
 * 2026-12-05 真机（每 4 秒一轮）：抽屉持有期间页签仍在报 0×0。原因是页签只要看到 `owner === null`
 * 就认领并重新挂 Surface——而抽屉在 `settled` 之前的那几帧里 owner 恰好是 null。所以必须有一个
 * **比持有权更早、也更晚结束**的信号：抽屉一开就登记，关到底才撤销；这期间页签一次都不许认领。
 */
let drawerRequested = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** 抽屉是不是正开着（比持有权早登记、比它晚撤销）。 */
export function isBypassEmbedDrawerRequested(): boolean {
  return drawerRequested
}

/** 抽屉开/关的第一件事：开时先登记，关时最后撤销。 */
export function requestBypassEmbedDrawer(active: boolean): void {
  if (drawerRequested === active) return
  drawerRequested = active
  notify()
}

/** 现在谁持有；`null` ＝ 没人持有。 */
export function getBypassEmbedHostOwner(): BypassEmbedHostOwner | null {
  return current
}

/** 订阅持有者变化（`useSyncExternalStore` 用）。 */
export function subscribeBypassEmbedHostOwner(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 认领持有权。`preempt` 只有抽屉该传。
 *
 * @returns 是否拿到（false ＝ 抽屉正拿着，页签这次不许动）
 */
export function claimBypassEmbedHost(
  owner: BypassEmbedHostOwner,
  options?: { readonly preempt?: boolean }
): boolean {
  // 抽屉开着的时候，页签**连认领都不许**：否则它一挂 Surface 就会发矩形（0×0 也算），
  // 把抽屉刚摆好的视图藏掉。这条比「谁持有」更早生效，正是补上那次漏掉的路径。
  if (owner === 'tab' && drawerRequested) return false
  if (current === owner) return true
  if (current !== null && options?.preempt !== true) return false
  current = owner
  notify()
  return true
}

/** 只释放自己那一份；别人拿着时什么都不做。 */
export function releaseBypassEmbedHost(owner: BypassEmbedHostOwner): void {
  if (current !== owner) return
  current = null
  notify()
}

/** 用例之间清空（模块级单例，不然一个用例能污染下一个）。 */
export function resetBypassEmbedHostOwner(): void {
  current = null
  drawerRequested = false
  listeners.clear()
}
