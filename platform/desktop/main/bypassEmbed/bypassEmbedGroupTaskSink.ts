/**
 * 群任务运行时的**出口**（2026-12-13）：平台只留注册位，产品把「写记录 / 推通知」接进来。
 *
 * 平台不碰产品数据：运行时把「这一次运行 + 这一版该写什么」交出去，
 * 没有注册就什么都不做——调用方据此不声称「已写记录」。
 */
import type { GroupTaskRecordRevision, GroupTaskRun } from './bypassEmbedGroupTaskRuntime'

export type GroupTaskSinkEvent =
  | Readonly<{ kind: 'record'; run: GroupTaskRun; revision: GroupTaskRecordRevision }>
  | Readonly<{ kind: 'notify'; run: GroupTaskRun }>

export type GroupTaskSink = (event: GroupTaskSinkEvent) => Promise<void> | void

let sink: GroupTaskSink | undefined

/** 产品启动时调一次；重复注册以后一次为准（幂等）。 */
export function setGroupTaskSink(next: GroupTaskSink | undefined): void {
  sink = next
}

/** 交一件事给产品；没注册回 false（不假装处理过）。 */
export async function deliverGroupTaskEvent(event: GroupTaskSinkEvent): Promise<boolean> {
  if (sink === undefined) return false
  await sink(event)
  return true
}

/** 用例用：清空注册。 */
export function forgetGroupTaskSinkForTest(): void {
  sink = undefined
}
