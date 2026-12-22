import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

/** 盘口三场开盘作业 id（迁移期沿用产品旧前缀，字符串不变；产品 id 由平台装配注入时传同一命名空间）。 */
export const MARKET_OPEN_SESSION_SLOTS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'analysisSessionSlots')

