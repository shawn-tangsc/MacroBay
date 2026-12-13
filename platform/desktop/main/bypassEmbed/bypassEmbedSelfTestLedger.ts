/**
 * 「测试群能力」的留痕规格（2026-12-13）：运行时只调这四个函数，不认识里面的字段。
 *
 * 这一单挂在**小道童**名下（actorKey='chief'）：它是非生肖的测试记录，不占十二格；
 * 对象就是群名（用户要的是「小道童 · 测试群能力」，群名区分每轮）；
 * 每步原文与用时由运行时原样交进来；终态一句「通过 / 为什么没走完」（人不当原因，2026-12-14）。
 */
import type { GroupTaskLedger } from './bypassEmbedGroupTaskRuntime'

export const SELF_TEST_WORK_KEY_PREFIX = 'selftest'

export const selfTestLedger: GroupTaskLedger = Object.freeze({
  actorKeyOf: () => 'chief',
  objectOf: (run) => run.roomName,
  stepsOf: (run) => run.steps,
  finalOf: (run) => {
    if (run.ok) return { status: 'succeeded' as const, summary: `通过 · ${String(run.seconds)} 秒` }
    // 运行时的 detail 本身就是「为什么没走完」；拿不到才写未记录，不拿「卡在谁」当原因。
    const why = run.detail.trim()
    // 运行时那句已经先说原因、人也在括号里；这里原样用，不重复拼人。
    const who = run.stuckAt === null ? '' : `（等的是 ${run.stuckAt.who}）`
    return { status: 'failed' as const, summary: why === '' ? `没走完，原因未记录${who}` : why }
  }
})
