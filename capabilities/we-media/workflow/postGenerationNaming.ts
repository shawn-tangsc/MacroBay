/**
 * 生成帖子这条线的**取名与降噪**（2026-12-15 从 `postGenerationWorkflow.ts` 抽出：那个文件贴 500 行门禁）。
 *
 * 全是纯函数、无状态：群名对象裁剪、群名末尾时刻、失败原话去内部码、按名/按序取步骤。
 * 行为与抽出前一字不差。
 */
import { postAgentIdByTitle, postAgentInfoOf } from '../agents/agentDirectory'
import type { GroupTaskRun, GroupTaskStep } from '@platform/ai/agent/capabilities/groupTask'
import { plainPhoneText } from './postGenerationNotifier'

/** 群名第三段（对象）上限：约 20 汉字以内，长了压对象。 */
export const NAME_OBJECT_MAX = 24

export const memberNameOf = (agentId: string): string | undefined =>
  postAgentInfoOf(agentId)?.title

/** 群名里不许出现内部标识，也不许因为标题自带「·」把三段撑成四段。 */
export const sanitizeObject = (title: string): string => {
  const cleaned = title.replace(/[·\n\r]/g, ' ').replace(/\s+/g, ' ').trim()
  const clipped = cleaned.length > NAME_OBJECT_MAX ? `${cleaned.slice(0, NAME_OBJECT_MAX)}…` : cleaned
  return clipped === '' ? '未指定对象' : clipped
}

/** 记录行与群名里的对象句（与正常记录同一句式）。 */
export const objectOfMaterial = (material: Readonly<{ title: string }>): string => `关于〈${material.title}〉的帖子`

/** 群名末尾的时刻：本地 HH:MM:SS（带秒：同一分钟内连点两次也不撞名）。 */
export const clockLabelOf = (at: Date): string => at.toTimeString().slice(0, 8)

/** 失败原话：去掉宿主内部码，只留人看得懂那句（不许把建群失败改写成「卡在第 1 棒」）。 */
export const readableFailureOf = (detail: string): string => detail
  .replace(/create-room-refused:\s*/gu, '')
  .replace(/\bbot\/refused\b/gu, '')
  .replace(/\s{2,}/gu, ' ')
  .replace(/^\s*·\s*/u, '')
  .trim()

/**
 * 业务缺稿阶梯之前就能确定的失败：建群/点名没成（0 步），或平台给了具名自动失败卡点
 * （`ok=false` 且带 `stuckAt`；`snapshotOf('进行中')` 的 `ok=false`/`detail='进行中'` 不算）。
 */
export function preBusinessFailureOf(run: GroupTaskRun): Readonly<{ status: 'failed'; summary: string }> | undefined {
  const reason = readableFailureOf(run.detail)
  if (run.steps.length === 0) {
    return { status: 'failed', summary: reason === '' ? '未开跑就失败（原因未记录）' : reason }
  }
  if (run.ok === false && run.stuckAt !== null && reason !== '' && reason !== '进行中') {
    return { status: 'failed', summary: reason }
  }
  return undefined
}

/** 按步骤序号取那一步（只在需要「第几棒」时用；认步与字段取值一律按步名）。 */
export const stepAtOf = (run: GroupTaskRun, index: number): GroupTaskStep | undefined =>
  run.steps.find((step) => step.index === index)

export const textAtOf = (run: GroupTaskRun, index: number): string => plainPhoneText(stepAtOf(run, index)?.data ?? '')

/** 按**步名**取那一步的原文（2026-12-14：不再按序号，序号偏了也不串）。 */
export const textOfNamedOf = (run: GroupTaskRun, name: string): string =>
  plainPhoneText(run.steps.find((step) => step.name === name)?.data ?? '')
