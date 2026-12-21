import type { JobRunOutcome } from '@platform/jobs/contracts/jobTypes'

import { OPTIONS_EXPIRY_DATABASE_UNAVAILABLE_REASON } from '../option-skew/optionSkewPolicy'
import type { OptionSkewRunResult } from './optionSkewRuntime'

export type OptionSkewRunReport = Readonly<{
  level: 'info' | 'warn'
  message: string
  outcome: JobRunOutcome
}>

/**
 * 一轮期权偏斜采集 → 作业日志与结论的唯一映射。
 *
 * 到期规模写库因日历库读口缺失而 unavailable 时，偏斜本身虽然记下了，这一轮仍**不报成功**：
 * 失败按 `options-expiry.calendar-database-unavailable` 记一条，读者在运行记录里看得见。
 */
export function optionSkewRunReport(result: OptionSkewRunResult): OptionSkewRunReport {
  if (result.state === 'recorded') {
    const expiryUnavailable = result.expirySnapshots
    if (expiryUnavailable !== undefined) {
      return {
        level: 'warn',
        message: `Option skew recorded for ${result.day}, but options expiry snapshots unavailable (${expiryUnavailable.failureCode}).`,
        outcome: {
          counts: { total: 1, succeeded: 0, failed: 1, skipped: 0 },
          reasonCode: OPTIONS_EXPIRY_DATABASE_UNAVAILABLE_REASON,
          reasons: { [OPTIONS_EXPIRY_DATABASE_UNAVAILABLE_REASON]: 1 }
        }
      }
    }
    return {
      level: 'info',
      message: `Option skew recorded for ${result.day}: ${result.riskReversal}.`,
      outcome: { counts: { total: 1, succeeded: 1, failed: 0, skipped: 0 } }
    }
  }
  const failure = 'failureCode' in result ? ` (${result.failureCode})` : ''
  return {
    level: 'warn',
    message: `Option skew round ended ${result.state}${failure}.`,
    outcome: {
      counts: result.state === 'disabled'
        ? { total: 1, succeeded: 0, failed: 0, skipped: 1 }
        : { total: 1, succeeded: 0, failed: 1, skipped: 0 }
    }
  }
}
