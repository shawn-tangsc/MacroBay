import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'
import type { JobContext } from '@platform/jobs'

import { weMediaLeadRole } from '../agents/roles'
import { currentCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'

type JobLog = Pick<JobContext, 'log' | 'jobRunId'>

/**
 * `we-media.candidate-pick`（manual）：**只由用户显式点击「生成帖子」触发（user-button）**。
 * 用户 12-24 定：初读 accept 入池只进池，不自动入队挑选、不签 pass、不叫醒、不生成；
 * 无 payload / gate-accept / 旧队列残留任务一律 no-op（只记日志，不签/复用 pass、不叫醒）。
 *
 * user-button：先重读可作主内容数（抛错/为 0 不签 pass 不叫醒）→ 事务内 claim 30 分钟 pickPass
 * （复用 gate-accept 旧 pass 时 trigger 升 user-button；已有 user-button 在途 pass 时 wakeOwner=false，
 * 本 job 只记日志 no-op，不 wake、不 invalidate）→ 只有 wakeOwner=true 才叫醒巳蛇；幂等键
 * `we-media.candidate-pick:user:<pass 行 rowid>`（不含 pass、不含凭据），pass 只进唤醒正文。
 */
export function candidatePickUserWakeKeyOf(pickPassRowId: number): string {
  return `we-media.candidate-pick:user:${String(pickPassRowId)}`
}

export function candidatePickWakeTextOf(input: Readonly<{
  pass: string
  counts?: Readonly<{ material: number; view: number }>
}>): string {
  return [
    '用户点了「生成帖子」：请从候选素材池/候选观点池里，挑出你认为最能引起读者共鸣的一组（AI 自己判断，代码不设分数/门槛）。',
    '「最合适」＝已入库、可写、未过期、有正文或链接的候选中，最可能让人点开、读完、转发的那条（赚曝光），不等于最重要/最稳；'
      + '先按技能里的评分表排出短名单，最后结合当前时效、是否已发/在编同题快评拍板（分数不落库不上屏）。',
    '先调 `list_post_candidate_context({ pickPass })` 看已发/在编同题：写过同题不再写（有新进展才续写），同题多条只取最强一条、其余不当补充。',
    '挑前调 `list_post_candidate_context` 的顶层 `hotTopics` 现场复核热点：还在榜且未回落才跟；掉榜/已热透/回落不跟；unavailable/empty/stale 属不可核，本轮不选热点候选、其余照常，不推断。',
    '主内容至少 1 条：`primaryMaterialId`（素材池可写、有正文或链接）或 `primaryViewId`（观点池可作主内容的观点，须标观点、只当观点不当事实与读数）；'
      + '两者都给时 material 为主、view 为补充（观点最多 1 条）；补充素材只用 `supplementaryMaterialIds`（素材池）；纯图片不能作主内容。',
    '先用 `list_post_candidates({ pickPass })` 看两池，愿挑就调 `pick_post_candidates(...)`，挑中按标准流程走完整 11 棒；'
      + '挑不出/不合适就不挑，不要勉强，凭据 30 分钟后自动失效。',
    `本次挑选凭据 pickPass：${input.pass}`
  ].join('\n')
}

export type CandidatePickJobDeps = Readonly<{
  port?: CandidateJobPort
  wake?: typeof wakeDshBotByName
}>

/** payload 只认 `{ trigger: 'user-button' }`；其它（无/坏/旧 gate-accept）一律返回 undefined。 */
export function candidatePickTriggerOf(payload: unknown): 'user-button' | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  return (payload as Record<string, unknown>).trigger === 'user-button' ? 'user-button' : undefined
}

export async function runCandidatePickJob(
  context: JobLog,
  deps: CandidatePickJobDeps = {},
  payload?: unknown
): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate pick: port not wired' })
    return
  }
  if (candidatePickTriggerOf(payload) !== 'user-button') {
    await context.log({
      level: 'info',
      message: 'candidate pick: ignored (only user-button trigger may start a pick)'
    })
    return
  }
  let mainCounts: Readonly<{ material: number; view: number }>
  try {
    mainCounts = port.pickableMainCounts()
  } catch (error) {
    await context.log({
      level: 'warn',
      message: 'candidate pick: main counts unreadable (no pass issued, no wake)',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (mainCounts.material + mainCounts.view === 0) {
    await context.log({
      level: 'info',
      message: 'candidate pick: no pickable main content, skipped (no pass issued, no wake)',
      metadata: { material: mainCounts.material, view: mainCounts.view }
    })
    return
  }
  const issued = port.issuePickPass('user-button')
  if (!issued.wakeOwner) {
    await context.log({
      level: 'info',
      message: 'candidate pick: pass already claimed by another wake owner, no-op',
      metadata: { reused: issued.reused }
    })
    return
  }
  const counts = port.pickableCounts()
  const wake = deps.wake ?? wakeDshBotByName
  let outcome: Awaited<ReturnType<typeof wakeDshBotByName>>
  try {
    outcome = await wake({
      botName: weMediaLeadRole.title,
      text: candidatePickWakeTextOf({ pass: issued.pass, counts }),
      idempotencyKey: candidatePickUserWakeKeyOf(issued.wakeId)
    }, {
      log: (event, fields) => {
        void context.log({
          level: fields.state === 'not-started' ? 'warn' : 'info',
          message: event,
          metadata: fields
        })
      }
    })
  } catch (error) {
    outcome = { ok: false, code: `wake-threw:${error instanceof Error ? error.message : String(error)}`, attempts: 0 }
  }
  if (!outcome.ok) {
    // 叫醒失败必须释放本次 user-button 在途凭据（下一次点击才能重新入队叫醒，不陷入 30 分钟 busy）。
    let released = false
    try {
      released = port.invalidatePickPass(issued.pass)
    } catch {
      released = false
    }
    await context.log({
      level: 'warn',
      message: 'candidate pick: wake failed (candidate state unchanged, pass invalidated)',
      metadata: { code: outcome.code, reused: issued.reused, released, material: counts.material, view: counts.view }
    })
    return
  }
  await context.log({
    level: 'info',
    message: 'candidate pick: woke snake for user-button request',
    metadata: { reused: issued.reused, material: counts.material, view: counts.view }
  })
}

export async function handleCandidatePickJob(payload: unknown, context: JobContext): Promise<void> {
  await runCandidatePickJob(context, {}, payload)
}
