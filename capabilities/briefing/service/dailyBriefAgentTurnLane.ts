import { DEFAULT_PERIOD_ID } from '../contracts/dailyBriefing'
import type { DailyBriefAgentTurnInput, DailyBriefAgentTurnResult } from './dailyBriefAgentTurn'
import { runDailyBriefAgentTurnBody } from './dailyBriefAgentTurn'

const laneWorkKeyOf = (input: DailyBriefAgentTurnInput): string => {
  const periodId = input.document.edition.periodId ?? DEFAULT_PERIOD_ID
  return `briefing:${input.document.edition.date}:${periodId}:${input.locale}`
}

/**
 * 一次生成尝试（一期 × 语言）就是一个任务：换段、选材纠正、回填、写作、修补续问整段
 * 走 runner 的按 bot 车道，与同 bot 的 ask_bot / 频道应答 / 叫醒串行（用户 2026-12-25）。
 * 旧/测试 runner 没有车道方法时直接跑本段。
 */
export async function runDailyBriefAgentTurn(input: DailyBriefAgentTurnInput): Promise<DailyBriefAgentTurnResult> {
  const runInTaskLane = input.runner.runInTaskLane
  if (runInTaskLane === undefined) return runDailyBriefAgentTurnBody(input)
  return runInTaskLane(laneWorkKeyOf(input), () => runDailyBriefAgentTurnBody(input))
}
