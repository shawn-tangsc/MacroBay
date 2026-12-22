import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { calendarJobId } from '../application/eventWatchIdentity'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

/** 日历发布分析的到点扫描作业 id（迁移期沿用产品旧前缀，字符串零变化）。 */
export const CALENDAR_RELEASE_ANALYSIS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'calendarReleaseAnalysis')

/** 提醒、巡检、采集与日程同步作业的定义 id（声明与实现逐字一致，供能力 manifest 声明）。 */
export const CALENDAR_EVENT_REMINDER_JOB = calendarJobId('calendar-event-reminder')
export const CALENDAR_INTEGRITY_JOB = calendarJobId('calendar-integrity-audit')
export const CALENDAR_NARWHAL_TICK_JOB = calendarJobId('refreshNarwhalCalendarTick.automatic')
export const CALENDAR_NARWHAL_SWEEP_JOB = calendarJobId('refreshNarwhalCalendarSweep.automatic')
export const CALENDAR_NARWHAL_HOLIDAYS_JOB = calendarJobId('refreshNarwhalHolidays.automatic')
export const CALENDAR_BEA_OFFICIAL_RELEASES_JOB = calendarJobId('refreshBeaOfficialReleases.schedule')
export const CALENDAR_BLS_SCHEDULE_AND_VALUES_JOB = calendarJobId('syncBlsScheduleAndValues.automatic')
export const CALENDAR_MARKET_REFRESH_JOBS = Object.freeze([
  calendarJobId('refreshMarketCalendar.automatic.economic-data'),
  calendarJobId('refreshMarketCalendar.automatic.financial-events'),
  calendarJobId('refreshMarketCalendar.automatic.central-bank-activities')
] as const)
