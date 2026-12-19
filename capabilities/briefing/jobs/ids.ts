import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/** 日报生成作业 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const DAILY_BRIEFING_JOB = jobDefinitionIdOf('market-intelligence', 'dailyBriefing')
