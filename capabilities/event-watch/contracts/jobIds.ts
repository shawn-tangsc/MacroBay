import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/** 日历发布分析的到点扫描作业 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const CALENDAR_RELEASE_ANALYSIS_JOB = jobDefinitionIdOf('market-intelligence', 'calendarReleaseAnalysis')
