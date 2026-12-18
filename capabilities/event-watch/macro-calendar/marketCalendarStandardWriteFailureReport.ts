import { describeCalendarWriteError } from './marketCalendarWriteErrorText'
import type { CalendarStandardWriteLayer } from './calendarStandardWriteLayer'
import type { MacroCalendarProviderId } from '../schema/macroCalendarContracts'
/**
 * 写库失败 → 健康记录 + 一行日志（用户 2026-11-19）。
 *
 * **两个写入点都走这一处**：官方发布入标准表、观测回填。逐字复制到第二个调用点，
 * 迟早出现「一处漏码、一处漏 streak」——那正是这一处被抽出来的原因。
 *
 * 从 `marketCalendarStandardBackfill` 抽出来（2026-12-14）：那个文件是回填逻辑，
 * 这条是「写入层记账」，两个调用方都要用；文件也贴着 500 行门禁。
 */
export function reportWriteFailure(
  writeLayer: Pick<CalendarStandardWriteLayer, 'recordAttempt'> | undefined,
  log: ((level: 'warn', event: string, fields?: Record<string, unknown>) => void) | undefined,
  providerId: string,
  counts: Readonly<{ failed: number; firstErrorCode?: 'standard-write-failed' | 'value-shape-rejected'
    firstErrorMessage?: string }>,
  at: string
): boolean {
  /**
   * **成功也记一笔**（用户 2026-11-19）：写入成功本身就是「这个写入方存在」的证据，
   * 而且保证将来失败时有地方落——今天 3222/3321 行失败只打日志，根因就是只在失败时找记录。
   */
  const writerId = isCalendarHealthProviderId(providerId) ? providerId : undefined
  if (writerId === undefined) return false
  const failed = counts.failed > 0 && counts.firstErrorCode !== undefined
  writeLayer?.recordAttempt({ writerId, at,
    outcome: failed
      ? { state: 'failed', failedRows: counts.failed, firstErrorCode: counts.firstErrorCode! }
      : { state: 'succeeded' } })
  if (failed) {
    log?.('warn', 'macro-calendar.standard.write-failed',
      { providerId, failedRows: counts.failed, firstErrorCode: counts.firstErrorCode,
        ...(counts.firstErrorMessage === undefined ? {} : { firstErrorMessage: describeCalendarWriteError(counts.firstErrorMessage) }),
        recorded: writeLayer !== undefined })
  }
  return failed
}

/** 有健康记录位的来源（闭集）：别的来源写库失败只打日志，不造一条假健康记录。 */
const isCalendarHealthProviderId = (value: string): value is MacroCalendarProviderId =>
  value === 'macro-calendar-fed' || value === 'macro-calendar-bls'
  || value === 'macro-calendar-bea' || value === '0xrouter'
