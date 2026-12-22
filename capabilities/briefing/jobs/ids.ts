import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

/** 日报生成作业 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const DAILY_BRIEFING_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'dailyBriefing')
