/**
 * 「这一行没存上」的记录（平台通知设置页的逐事件推送开关）。
 *
 * 模块级、只在渲染层内存里、不落盘：设置页切走再回来时组件会卸载，失败提示若只活在组件
 * state 里，读者回来就看不到「刚才没存上」了。提示活到**写成功**，或**平台读回的值等于
 * 当时想写的值**（说明那次写其实生效了）。
 *
 * 键是事件 id；一个事件只记一个「当时想写的值」。
 */
const failedWrites = new Map<string, boolean>()

export function markChannelEventWriteFailed(eventId: string, desired: boolean): void {
  failedWrites.set(eventId, desired)
}

export function clearChannelEventWriteFailure(eventId: string): void {
  failedWrites.delete(eventId)
}

/** 测试与域重置用（正常 API，不是测试后门）。 */
export function clearAllChannelEventWriteFailures(): void {
  failedWrites.clear()
}

export function failedChannelEventWriteIds(): readonly string[] {
  return [...failedWrites.keys()]
}

export function failedChannelEventWriteDesired(eventId: string): boolean | undefined {
  return failedWrites.get(eventId)
}
