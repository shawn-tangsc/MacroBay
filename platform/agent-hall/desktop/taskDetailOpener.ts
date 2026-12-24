/**
 * 殿详情抽屉的跨层打开口（2026-12-25）：能力包 / 产品页不能 import shell，需要一个最小的平台入口
 * 把「打开某条工作记录的殿详情」交给壳里常驻的抽屉宿主（`HallTaskDetailHost`）。
 *
 * 只是转发：不取数、不认识任何业务类型、不复制抽屉；壳的宿主负责把 workKey 读成 detail，
 * 并用既有的 `TaskDetailDrawer` + 详情注册表渲染。首页/殿页原有的打开路径保持不变。
 */
export type HallTaskDetailOpenRequest = Readonly<{
  workKey: string
  /** 关闭后把焦点还给谁（触发点）；壳宿主在关闭时执行 focus。 */
  returnFocusTo?: HTMLElement | null
}>

type HallTaskDetailListener = (request: HallTaskDetailOpenRequest) => void

const listeners = new Set<HallTaskDetailListener>()

export function openHallTaskDetail(
  workKey: string,
  options: Readonly<{ returnFocusTo?: HTMLElement | null }> = {}
): void {
  if (typeof workKey !== 'string' || workKey.trim() === '') return
  const request: HallTaskDetailOpenRequest = Object.freeze({
    workKey,
    ...(options.returnFocusTo == null ? {} : { returnFocusTo: options.returnFocusTo })
  })
  for (const listener of listeners) listener(request)
}

export function subscribeHallTaskDetail(listener: HallTaskDetailListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
