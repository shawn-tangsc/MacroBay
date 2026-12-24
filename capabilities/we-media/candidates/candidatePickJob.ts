import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'
import type { JobContext } from '@platform/jobs'

import { weMediaLeadRole } from '../agents/roles'
import { currentCandidateJobPort, type CandidateJobPort } from './candidateJobPorts'

type JobLog = Pick<JobContext, 'log' | 'jobRunId'>

/**
 * `we-media.candidate-pick`（manual）：初读 accept 入池后叫醒巳蛇挑一次。
 * 已有未用且未过期的 pickPass 就复用，否则生成一条 30 分钟的 pass；
 * 唤醒消息给 pickPass、两池可挑条数与 list/pick 工具提示。叫醒失败只记日志，不改候选状态、不重试刷状态；
 * pass 不上日志、不进渲染层（只放在唤醒消息里）。
 */
/** 幂等键用本次 jobRunId（同一轮重试同键）；pass 只留在唤醒消息正文，不进 requestId。 */
export function candidatePickWakeKeyOf(jobRunId: string): string {
  return `we-media.candidate-pick:${jobRunId}`
}

export function candidatePickWakeTextOf(input: Readonly<{
  pass: string
  counts: Readonly<{ material: number; view: number }>
}>): string {
  return [
    `候选池里有可挑候选：素材 ${String(input.counts.material)} 条、观点 ${String(input.counts.view)} 条。`,
    `本次挑选凭据 pickPass：${input.pass}`,
    '先调 `list_post_candidates({ pickPass })` 看两池可挑候选（编号、池、标题/正文、提供方、有效期状态）；',
    '愿挑就调 `pick_post_candidates({ pickPass, primaryMaterialId?, primaryViewId?, supplementaryMaterialIds?, readerMessage? })`：'
      + '主内容可用 primaryMaterialId 或 primaryViewId，至少给一个；两者都给时 material 主、view 补充；只给 primaryViewId 时观点作主内容（只当观点、不当事实与读数，引用须带 @handle 与原帖链接）；'
      + '补充素材只用 supplementaryMaterialIds（仅素材池、有正文或链接，纯图片不作素材）；观点最多 1 条；',
    '选中后这一单按标准流程走完整 11 棒；不挑可以忽略，凭据 30 分钟后自动失效，不必勉强挑。'
  ].join('\n')
}

export type CandidatePickJobDeps = Readonly<{
  port?: CandidateJobPort
  wake?: typeof wakeDshBotByName
}>

export async function runCandidatePickJob(context: JobLog, deps: CandidatePickJobDeps = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate pick: port not wired' })
    return
  }
  const issued = port.issuePickPass('gate-accept')
  const counts = port.pickableCounts()
  const wake = deps.wake ?? wakeDshBotByName
  let outcome: Awaited<ReturnType<typeof wakeDshBotByName>>
  try {
    outcome = await wake({
      botName: weMediaLeadRole.title,
      text: candidatePickWakeTextOf({ pass: issued.pass, counts }),
      idempotencyKey: candidatePickWakeKeyOf(context.jobRunId)
    })
  } catch (error) {
    outcome = { ok: false, code: `wake-threw:${error instanceof Error ? error.message : String(error)}`, attempts: 0 }
  }
  if (!outcome.ok) {
    await context.log({
      level: 'warn',
      message: 'candidate pick: wake failed (candidate state unchanged)',
      metadata: { code: outcome.code, reused: issued.reused, material: counts.material, view: counts.view }
    })
    return
  }
  await context.log({
    level: 'info',
    message: 'candidate pick: woke snake',
    metadata: { reused: issued.reused, material: counts.material, view: counts.view }
  })
}

export async function handleCandidatePickJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidatePickJob(context)
}
