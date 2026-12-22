/**
 * data-sources 自己的作业定义（纯数据构造，不注册、不排期）。
 *
 * 作业 id 迁移期沿用产品旧前缀，命名空间由平台装配注入的产品 id 拼出（能力层不写死产品 id）。
 * 排期/启停仍由运行时那一侧决定：采集作业按源启用开关经 `sourceRuntimeOrchestrator` 排期，
 * 回捞作业注册时自行 `setSchedule`；其余流水线作业由事件/读者动作入队（不排期）。
 */
import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

import { INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB } from '../contracts/jobIds'
import { rawRecordRecoveryDefinition } from '../application/rawRecordRecoveryJob'

/** 定时回捞作业的显示名：运行日志与定时任务页直接显示它，必须双语。 */
export const INTELLIGENCE_RAW_RECORD_RECOVERY_JOB_TITLE = Object.freeze({
  'zh-CN': '补齐待归一化的原始记录',
  'en-US': 'Recover pending raw records'
})

/** 回捞作业定义：定义 id 与标题由装配方身份派生/传入，handler id 归本包契约。 */
export function intelligenceRawRecordRecoveryJobDefinition(
  input: Readonly<{ definitionId?: string; title?: Readonly<Record<string, string>> }> = {}
) {
  return rawRecordRecoveryDefinition({
    definitionId: input.definitionId ?? jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'recover-pending-raw-records'),
    title: input.title ?? INTELLIGENCE_RAW_RECORD_RECOVERY_JOB_TITLE
  })
}

/**
 * 启动时补跑一次原始记录归一化的一次性定义（原产品 `intelligenceModuleContracts` 里）。
 * 与回捞共用 `normalizeRawRecords` handler，但以 `startup` 触发、不排期；它只在启动链里
 * 入队一次并等待终态，所以定义 id 是独立的。
 */
export function intelligenceRawRecordStartupRecoveryJobDefinition() {
  return {
    id: `${LEGACY_JOB_DEFINITION_NAMESPACE}.startup-recover-pending-raw-records`,
    owner: 'capability' as const,
    capabilityId: 'data-sources',
    handlerId: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
    title: 'Recover pending intelligence raw records',
    trigger: { kind: 'startup' as const },
    payload: {}
  }
}
