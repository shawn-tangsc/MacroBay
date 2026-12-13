/**
 * 「测试群能力」的留痕规格（2026-12-13）：运行时只调这四个函数，不认识里面的字段。
 *
 * 这一单挂在**小道童**名下（actorKey='chief'）：它是非生肖的测试记录，不占十二格；
 * 对象就是群名（用户要的是「小道童 · 测试群能力」，群名区分每轮）；
 * 每步原文与用时由运行时原样交进来；终态一句「通过 / 卡在谁」。
 */
import type { GroupTaskLedger } from './bypassEmbedGroupTaskRuntime'

export const SELF_TEST_WORK_KEY_PREFIX = 'selftest'

export const selfTestLedger: GroupTaskLedger = Object.freeze({
  actorKeyOf: () => 'chief',
  objectOf: (run) => run.roomName,
  stepsOf: (run) => run.steps,
  finalOf: (run) => (run.ok
    ? { status: 'succeeded' as const, summary: `通过 · ${String(run.seconds)} 秒` }
    : { status: 'failed' as const, summary: `卡在 ${run.stuckAt === null ? '未知' : `${run.stuckAt.who}（${run.stuckAt.step}）`}` })
})
