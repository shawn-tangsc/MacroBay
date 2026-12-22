import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

/**
 * The job id lives on its own so the schedule owner and the data-changed map cannot drift apart.
 *
 * §4.1.9：拥有 handler 的能力包用 `jobDefinitionIdOf(namespace, suffix)` 声明迁移期 job id；
 * namespace 仍是产品旧前缀，等 A9/B4 改命名空间后收回。
 */
export const OPTION_SKEW_COLLECT_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-option-skew')
