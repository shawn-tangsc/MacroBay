import { conversationLane, ConversationLaneError } from '@platform/ai/conversation-lane/conversationLane'

/**
 * 进程级「按 bot 串行」的车道（用户 2026-12-25：同一 bot 忙时排队换段，不退回旧 part）。
 *
 * 为什么不是端口实例自己的队列：`dshInvocationPort` 的 `queues` 是每个 port 私有的，
 * 组合根每次 resolve 新建端口、ask_bot 每次 invoke 新建端口，频道/叫醒/兜底补投根本不经过端口；
 * 跨入口要同一把锁，只能复用进程内唯一那条 `conversationLane`（分析作者早已按 botId 用它）。
 *
 * 持锁范围是**整段任务**（换段 + 第一问 + 链内后续问答）：只在换段前排队不够，下一单会在
 * 上一单还在跑时把会话切走。租期沿用 `conversationLane` 默认 15 分钟，任务自己结束才放行。
 */
export const DSH_BOT_LANE_LEASE_MS = 15 * 60_000

export async function runInBotLane<T>(
  input: Readonly<{
    botId: string
    workKey: string
    log?: (event: string, fields: Record<string, unknown>) => void
  }>,
  task: () => Promise<T>
): Promise<T> {
  try {
    const result = await conversationLane.run({
      laneKey: input.botId,
      workKey: input.workKey,
      leaseMs: DSH_BOT_LANE_LEASE_MS
    }, task)
    return result.value
  } catch (error) {
    // 任务里再对同一 bot 入队会死等自己：只放行这一种（且留一行），其余错误照常抛出。
    if (error instanceof ConversationLaneError && error.code === 'lane-reentrant') {
      input.log?.('dsh-bot-lane-reentrant', { workKey: input.workKey })
      return task()
    }
    throw error
  }
}
