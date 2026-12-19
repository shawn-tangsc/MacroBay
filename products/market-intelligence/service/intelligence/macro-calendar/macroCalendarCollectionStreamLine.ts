import { resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { beginSourceCollectionStreamLine, type SourceCollectionStreamLine } from '../jobs/sourceCollectionStreamLine'
import { currentHallStreamLanguage } from '@capabilities/event-watch'

const SOURCE_NAMES = 'settings.intelligenceSources.sourceNames'

/**
 * 日历源的 zsh 流水行（丑牛 · 定时采集 · 源名 · 完成/失败/已跳过）。
 * 源名取设置页同一张 `settings.intelligenceSources.sourceNames` 表，不另造名字。
 */
export function beginCalendarCollectionStreamLine(sourceId: string): SourceCollectionStreamLine {
  const language = currentHallStreamLanguage()
  const localized = resolveProductTextKey(language, `${SOURCE_NAMES}.${sourceId}`).trim()
  return beginSourceCollectionStreamLine({ sourceId, ...(localized === '' ? {} : { sourceName: localized }) })
}

export function failCollectionStream(stream: SourceCollectionStreamLine | undefined, error: unknown): void {
  if (stream === undefined) return
  const message = error instanceof Error ? error.message.trim() : ''
  stream.fail(message === '' ? {} : { reason: message })
}

export function settleOfficialScheduleStream(
  stream: SourceCollectionStreamLine | undefined,
  result: unknown
): void {
  if (stream === undefined || result === null || typeof result !== 'object' || Array.isArray(result)) return
  const value = result as Readonly<Record<string, unknown>>
  if (value.state === 'skipped' || value.state === 'failed') {
    const outcome = typeof value.failureCode === 'string' ? { reasonCode: value.failureCode } : {}
    if (value.state === 'skipped') stream.skip(outcome)
    else stream.fail(outcome)
    return
  }
  if (value.state === 'updated') {
    if (value.healthStatus === 'healthy') stream.finish()
    else if (value.healthStatus === 'paused') stream.skip({ reasonCode: 'provider-disabled' })
    else stream.fail({ reasonCode: 'collect-failed' })
    return
  }
  stream.fail({})
}
