import type { HostRoomClient } from './dshHostRooms.ts'
import type { GroupTaskRun, GroupTaskStepSpec, GroupTaskWorkflow } from './dshGroupTaskRuntime.ts'

/** 下一棒的 seed（文本 + 规则文件路径）；由业务 `wakeNextStep` 钩子给出。 */
export type GroupTaskWakeSeed = Readonly<{ text: string; rulesRef?: string }>

/**
 * R2 按棒新上下文：交付被接受、cursor 推进到 `stepIndex` 后，先给下一棒执行者换干净段
 *（`groupNewPart` 只对空闲成员生效），再发一条带 @下一棒 的 seed 消息。seed 由运行时发，
 * 不进入步骤/推进统计。换段缺失/抛错/skipped 只记日志，照常发 seed，不丢步骤、不重试。
 */
export async function wakeNextStepOf(input: Readonly<{
  workflow: GroupTaskWorkflow
  run: GroupTaskRun
  stepIndex: number
  next: GroupTaskStepSpec
  nextBotId: string
  rooms: HostRoomClient
  log?: (event: string, fields?: Record<string, unknown>) => void
  seedTexts?: Set<string>
}>): Promise<boolean> {
  const hook = input.workflow.wakeNextStep
  if (typeof hook !== 'function') return false
  let seed: GroupTaskWakeSeed | undefined
  try {
    seed = hook({ stepIndex: input.stepIndex, run: input.run })
  } catch (error) {
    input.log?.('wake-next-step-failed', {
      step: input.stepIndex, actor: input.next.actor.name,
      detail: error instanceof Error ? error.message : String(error)
    })
    return false
  }
  if (seed === undefined || seed.text.trim() === '') return false
  const botId = input.nextBotId
  if (botId !== '') {
    const groupNewPart = input.rooms.groupNewPart
    if (groupNewPart === undefined) {
      input.log?.('group-new-part-fallback', { step: input.stepIndex, actor: input.next.actor.name, reason: 'missing' })
    } else {
      try {
        const result = await groupNewPart.call(input.rooms, { roomId: input.run.roomId, botIds: [botId] })
        if (!result.ok) {
          input.log?.('group-new-part-fallback', { step: input.stepIndex, actor: input.next.actor.name, reason: result.reason })
        } else {
          const value = result.value
          const done = value.switched.some((entry) => entry.botId === botId)
            || value.alreadyClean.some((entry) => entry.botId === botId)
          if (!done) {
            const skipped = value.skipped.find((entry) => entry.botId === botId)
            input.log?.('group-new-part-fallback', { step: input.stepIndex, actor: input.next.actor.name, reason: skipped?.reason ?? 'not-switched' })
          }
        }
      } catch (error) {
        input.log?.('group-new-part-fallback', {
          step: input.stepIndex, actor: input.next.actor.name, reason: 'threw',
          detail: error instanceof Error ? error.message : String(error)
        })
      }
    }
  }
  const text = `@${input.next.actor.name} ${seed.text}`
  try {
    const posted = await input.rooms.postMessage({ sessionId: input.run.roomId, text })
    if (!posted.ok) input.log?.('wake-next-step-post-failed', { step: input.stepIndex, actor: input.next.actor.name, reason: posted.reason })
    else input.seedTexts?.add(text.trim())
  } catch (error) {
    input.log?.('wake-next-step-post-failed', {
      step: input.stepIndex, actor: input.next.actor.name,
      detail: error instanceof Error ? error.message : String(error)
    })
  }
  return true
}
