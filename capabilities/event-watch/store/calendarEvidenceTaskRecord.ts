import type { DatabaseSync } from 'node:sqlite'
import { appendVersioned, type VersionedStorePort } from '@platform/agent-hall/runtime/versionedAppend'

import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf, workLogPolicy, type WorkLogAiActionStatus, type WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import { eventWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import { webBackfillObjectOf } from './workLogLateRows'

/**
 * **日历取证的任务链**（Chief 2026-12-12 定）：`workKey = calendar-evidence:<requestKey>`，
 * 一行一个阶段变化（rev 递增、不原地改），阶段只放 `step` 附注，**不新增状态枚举**：
 *
 * - rev1 `running` / `step=accepted`：读者按下了这一条，已经在队里；
 * - rev2 `running` / `step=working`：开始干活（有群名就带上，建群成功/失败都只是附注）；
 * - 终态 `succeeded` / `failed` / `refused` / `step=final`：补到了 / 补不到 / 平台明确拒。
 *
 * 与 W7 的尝试行**并存、互不替代**：任务链看「这一单现在什么状态」，
 * 尝试行看「每一次试了什么、结果如何」。两层用两个键，不能合成一条。
 *
 * 为什么单独一个模块：`workLogWritePoints.ts` 已顶到 500 行门禁，而这一层是「跨库事后补记」，
 * 与 W7/W8 同族，写法也照它们：业务已经落库，日志写不进去只记具名日志、绝不回滚。
 */
export type EvidenceTaskStep = 'accepted' | 'working' | 'final'
export type EvidenceTaskStatus = Extract<WorkLogAiActionStatus, 'running' | 'succeeded' | 'failed' | 'refused'>

export type EvidenceTaskRecorder = (input: Readonly<{
  /** 任务身份（不带时间与次数）：`oxDivisionTaskKeyOf` 的产物，重放落回同一串。 */
  requestKey: string
  status: EvidenceTaskStatus
  step: EvidenceTaskStep
  occurredAt: string
  /** 这一单的群（建群成功才有）；建群失败只是缺这一格，不改状态。 */
  groupName?: string
  /** 这一条的值身份（`国家|码|期次`），展开时用来定位。 */
  objectKey?: string
  reasonCode?: string
  /** 这一次尝试的独立上下文（part）：终态行按它点回会话（架构师 2026-12-12）。 */
  sessionId?: string
}>) => boolean

export const CALENDAR_EVIDENCE_TASK_PREFIX = 'calendar-evidence:'

/** 任务链的工作键：一处拼法，读口与写口都用它。 */
export function calendarEvidenceTaskKeyOf(requestKey: string): string {
  return `${CALENDAR_EVIDENCE_TASK_PREFIX}${requestKey}`
}

/**
 * 这只登记过的那一类行标题键（`.webBackfill`）。
 * 标题句子在文案表，库里只存键与参数；声明唯一来源是本包 `workLogActorDeclaration`。
 */
function titleKeyOf(suffix: string): string | undefined {
  return eventWatchActorDeclaration.titleKeys.find((key) => key.endsWith(suffix))
}

export function createEvidenceTaskRecorder(
  deps: Readonly<{ database: DatabaseSync; workLog: Pick<VersionedStorePort, 'appendWorkLog'> }>
): EvidenceTaskRecorder {
  return (input) => {
    const titleKey = titleKeyOf('.webBackfill')
    if (titleKey === undefined) return false
    const workKey = calendarEvidenceTaskKeyOf(input.requestKey)
    const latest = deps.database.prepare(`select revision, status, json_extract(payload_json,'$.step') as step
      from ${workLogPolicy.table} where work_key=? order by revision desc limit 1`)
      .get(workKey) as { revision: number; status: string; step: string | null } | undefined
    // 同阶段同状态重复写（重放、重启补记）不追加：任务链只记「变化」。
    if (latest !== undefined && latest.status === input.status && latest.step === input.step) return false
    const revision = Number(latest?.revision ?? 0) + 1
    const summary = summaryOf(input)
    try {
      const row = {
        workKey,
        revision,
        actorKey: 'zodiac-ox',
        occurredAt: input.occurredAt,
        recordedAt: input.occurredAt,
        detailRef: {
          requestKey: input.requestKey,
          ...(input.objectKey === undefined ? {} : { objectKey: input.objectKey }),
          ...(input.groupName === undefined ? {} : { groupName: input.groupName }),
          ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
          ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId })
        },
        moduleId: CALENDAR_PRODUCT_ID,
        // 任务链那一行也要有对象：殿上第二行才说得出「这是哪一条」的取证（与 W7 尝试行同一个取名）。
        ...(input.objectKey === undefined ? {} : (() => {
          const object = webBackfillObjectOf(input.objectKey)
          return object === undefined ? {} : { titleParams: { object } }
        })()),
        payload: { summary, step: input.step,
          ...(input.groupName === undefined ? {} : { groupName: input.groupName }) },
        eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
        status: unifiedWriteStatusOf(input.status),
        titleKey,
        triggerRuleId: null
      } satisfies WorkLogEntryInput
      appendVersioned(deps.workLog, row, () => row.payload, { throwOnFailure: true })
      return true
    } catch (error) {
      // 与 W7/W8 同一条：取证已经入队/落库，日志写不进去只是日志的事。
      console.warn('MI_WORK_LOG_APPEND_FAILED', {
        workKey, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }
}

/**
 * 原因码的人话（用户 2026-12-12）：殿上摘要出现过「取证没成 · expired」，读者看不懂。
 * **码本身仍留在 `detailRef.reasonCode` 供机器查**；摘要只说人话，不出现任何裸码。
 * 认不出的码也只写一句人话（原因在详情里），绝不把码原样搬上屏。
 */
const HUMAN_REASONS: Readonly<Record<string, string>> = Object.freeze({
  expired: '已过补值窗口，不再重试',
  'attempts-exhausted': '补了 6 次没补到，已停',
  'not-found': '没找到值',
  'source-error': '来源这几次没给',
  'value-present': '已经有值了，不用再补',
  'group-create-refused': '群没建成，取证照常'
})

export function humanReasonOf(reasonCode: string | undefined): string | undefined {
  if (reasonCode === undefined || reasonCode === '') return undefined
  return HUMAN_REASONS[reasonCode] ?? '原因记在详情里'
}

/** 摘要给人看：说明「这一单走到哪了」，不写步骤名、不写内部编号、不出现原因码。 */
function summaryOf(input: Parameters<EvidenceTaskRecorder>[0]): string {
  const reason = humanReasonOf(input.reasonCode)
  if (input.status === 'succeeded') return '取证完成'
  if (input.status === 'refused') return `没有可用的取证手段${reason === undefined ? '' : ` · ${reason}`}`
  if (input.status === 'failed') return `取证没成${reason === undefined ? '' : ` · ${reason}`}`
  if (input.step === 'working') return '开始取证'
  return '已入队，等着查'
}
