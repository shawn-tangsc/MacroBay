/**
 * **链式登记源开关回调**（2026-12-15 从装配根抽出来）。
 *
 * 一个源可能有多条 listener（偏斜的排期 + 日历的开关缓存），直接 `set` 会把先登记那条挤掉——
 * 那正是「拨了开关、偏斜作业不动」的来源。这里只做「把新的接在旧的后面」，不判断、不记账。
 *
 * 为什么单独一处：装配根顶在体积基线上（只减不增），这类闭包每加一条就要多一行。
 */
export type SourceToggleListeners = Map<string, () => void>

export function chainSourceToggle(
  listeners: SourceToggleListeners
): (sourceId: string, refresh: () => void | Promise<void>) => void {
  return (sourceId, refresh) => {
    const previous = listeners.get(sourceId)
    listeners.set(sourceId, () => { previous?.(); void refresh() })
  }
}
