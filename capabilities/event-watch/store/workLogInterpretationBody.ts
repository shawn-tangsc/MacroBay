import type { DatabaseSync } from 'node:sqlite'

/**
 * 殿行展开的正文解析（用户 2026-12-11）：殿行在**分析库**、解读表在**日历库**。
 *
 * 抽成独立模块的唯一理由：bootstrap 有体积基线，跨库那几行写在那儿就会顶穿；
 * 逻辑本身只有一件事——`detail_ref` 指向解读表时，用日历库把那一行正文读回来。
 *
 * 读不到（行不在、键不对）返回 `undefined`：殿不画空白冒充「读到了」。
 * 只认登记过的那张表，其它指针原样返回 undefined，不猜不拼。
 */
export function interpretationBodyResolverOf(
  calendarDatabase: Pick<DatabaseSync, 'prepare'>
): (detailRef: Readonly<Record<string, unknown>>) => string | undefined {
  return (detailRef) => {
    if (detailRef.table !== 'mi_macro_calendar_event_interpretation') return undefined
    const eventKey = detailRef.interpretationEventKey
    const dataKey = detailRef.dataKey
    if (typeof eventKey !== 'string' || typeof dataKey !== 'string') return undefined
    try {
      const row = calendarDatabase.prepare(
        'select text from mi_macro_calendar_event_interpretation where event_key = ? and data_key = ? limit 1'
      ).get(eventKey, dataKey) as { text: string | null } | undefined
      return typeof row?.text === 'string' && row.text.trim() !== '' ? row.text : undefined
    } catch {
      return undefined
    }
  }
}

/**
 * 把跨库正文读口接到殿的读口上（一行调用，装配根用它）。
 * 传进来的必须是**殿读的那个库**的读口（分析库）与**解读表所在的库**（日历库）。
 */
export function wireInterpretationBodyReader(
  workLog: Readonly<{ setInterpretationBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => string | undefined) => void }>,
  calendarDatabase: Pick<DatabaseSync, 'prepare'>
): void {
  workLog.setInterpretationBodyReader?.(interpretationBodyResolverOf(calendarDatabase))
}
