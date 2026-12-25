/**
 * §9.34 收口两件收尾（原「收口发布兜底」文件）：终态版暂存 + 收口结束通知。
 *
 * 2026-12-25 §9.34 起生成收口不再自动发布（发布由用户在帖子列表点「发送」走同一发布核心）；
 * 旧的收口兜底发布函数按死代码规矩已删除，不再保留导出。
 */
import type { GroupTaskFinish, GroupTaskMonitor, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import type { PostGenerationMaterial } from './postGenerationMaterial'
import { pushFinishOnce, type DeliveryState } from './postGenerationDelivery'
import type { PostNotificationDraft } from './postGenerationNotifier'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export type DeferredTerminal = Readonly<{ revision: number; object: string; summary: string; monitor?: GroupTaskMonitor }>
export type TerminalDeferState = { pushCalled: boolean; deferredTerminal?: DeferredTerminal }
export type RunRevisionLike = Readonly<{
  revision: number
  status: 'running' | 'succeeded' | 'failed' | 'refused'
  object: string
  summary: string
  monitor?: GroupTaskMonitor
}>

/**
 * 运行时 `complete` 收口会先写一版终态记录；它不经过 push 回调，所以终态版不能在发布兜底之前落盘。
 * 这里把那条终态版暂存（monitor/extra 一起），由 `recordAfterRunOf` 在发布结果确定后写**唯一**终态版
 * （revision 与运行时终态版对齐）。finishWithOf 路径的 push 回调先跑过，终态版照旧当场写。
 */
export function appendRunRevisionOf(input: Readonly<{
  state: TerminalDeferState
  current: GroupTaskRun
  revision: RunRevisionLike
  append: (current: GroupTaskRun, revision: number, status: RunRevisionLike['status'], object: string, extra?: Readonly<Record<string, unknown>>, summary?: string) => void
}>): void {
  const { state, revision } = input
  if (!state.pushCalled && revision.status !== 'running') {
    state.deferredTerminal = {
      revision: revision.revision, object: revision.object, summary: revision.summary,
      ...(revision.monitor === undefined ? {} : { monitor: revision.monitor })
    }
    return
  }
  input.append(input.current, revision.revision, revision.status, revision.object, revision.monitor === undefined ? {} : { monitor: revision.monitor }, revision.summary)
}

/**
 * 收口时唯一顺序：不再自动发布，只走既有结束通知（成功收口对成稿会按 awaiting-send 跳过推送）。
 */
export async function settleFinishPushOf(input: Readonly<{
  finish: GroupTaskFinish
  run: GroupTaskRun
  material: PostGenerationMaterial
  push?: (draft: PostNotificationDraft) => Promise<unknown>
  log?: LogFn
}>): Promise<Readonly<{ finish: GroupTaskFinish; pushState: DeliveryState }>> {
  const settled = input.finish
  const pushState = await pushFinishOnce({
    finish: settled, run: input.run, material: input.material,
    ...(input.push === undefined ? {} : { push: input.push }),
    log: (message) => input.log?.('warn', 'post-generation-push-failed', { message })
  })
  return { finish: settled, pushState }
}
