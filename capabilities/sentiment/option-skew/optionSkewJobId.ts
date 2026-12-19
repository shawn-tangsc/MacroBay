import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/**
 * The job id lives on its own so the schedule owner and the data-changed map cannot drift apart.
 *
 * §4.1.9：拥有 handler 的能力包用 `jobDefinitionIdOf(namespace, suffix)` 声明迁移期 job id；
 * namespace 仍是产品旧前缀，等 A9/B4 改命名空间后收回。
 */
export const OPTION_SKEW_COLLECT_JOB_ID = jobDefinitionIdOf('market-intelligence', 'collect-option-skew')
