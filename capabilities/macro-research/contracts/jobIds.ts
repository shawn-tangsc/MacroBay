import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/** 每日宏观兜底分析的作业 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const DAILY_MACRO_ANALYSIS_JOB = jobDefinitionIdOf('market-intelligence', 'dailyMacroAnalysis')
