import { currentHallStreamLanguage } from '../store/workLogStreamLanguage'

export type CalendarCollectionStreamLine = Readonly<{
  finish: (outcome?: Readonly<{ counts?: Readonly<{ appended: number }>; reason?: string; reasonCode?: string }>) => void
  fail: (outcome: Readonly<{ counts?: Readonly<{ appended: number }>; reason?: string; reasonCode?: string }>) => void
  skip: (outcome?: Readonly<{ counts?: Readonly<{ appended: number }>; reason?: string; reasonCode?: string }>) => void
}>

export type CalendarCollectionStreamLineDeps = Readonly<{
  resolveSourceName: (language: 'zh-CN' | 'en-US', key: string) => string
  beginSourceCollectionStreamLine: (input: Readonly<{ sourceId: string; sourceName?: string }>) => CalendarCollectionStreamLine
}>

const SOURCE_NAMES = 'settings.intelligenceSources.sourceNames'

/**
 * 日历源的 zsh 流水行（丑牛 · 定时采集 · 源名 · 完成/失败/已跳过）。
 * 源名取设置页同一张 `settings.intelligenceSources.sourceNames` 表，不另造名字。
 */
export function beginCalendarCollectionStreamLine(sourceId: string, deps: CalendarCollectionStreamLineDeps): CalendarCollectionStreamLine {
  const language = currentHallStreamLanguage()
  const localized = deps.resolveSourceName(language, `${SOURCE_NAMES}.${sourceId}`).trim()
  return deps.beginSourceCollectionStreamLine({ sourceId, ...(localized === '' ? {} : { sourceName: localized }) })
}

export function failCollectionStream(stream: CalendarCollectionStreamLine | undefined, error: unknown): void {
  if (stream === undefined) return
  const message = error instanceof Error ? error.message.trim() : ''
  stream.fail(message === '' ? {} : { reason: message })
}

export function settleOfficialScheduleStream(
  stream: CalendarCollectionStreamLine | undefined,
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
