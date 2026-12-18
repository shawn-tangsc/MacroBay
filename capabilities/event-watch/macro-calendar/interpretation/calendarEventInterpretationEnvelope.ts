import { createHash } from 'node:crypto'

/**
 * 解读用的**冻结信封**（R36 技术方案 §4）：模型只看这一小袋事实，不读新闻全文、不读别的事件、
 * 不自己再拉数。信封里有什么，解读才被允许说什么——事实校验的允许集就是从它算出来的。
 *
 * 为什么冻结在读取时算、而不在生成后再算：同一组数（`data_key` 相同）必须给出同一个信封，
 * 否则「为什么这条解读这么说」在事后无法复核。`snapshotHash` 就是这份信封的指纹，随解读一起落库。
 */
export type CalendarInterpretationEventFacts = Readonly<{
  eventKey: string
  /** 给读者看的名字（标题或指标名）；模型只把它当上下文，不据此推断别的。 */
  title: string
  country: string
  importance: 'high' | 'medium' | 'low'
  periodKey: string
  scheduledDate: string
  scheduledAt?: string
  actual?: string
  previous?: string
  consensus?: string
  /** 原始数值（展示串按精度取整之前的那一位）；没有就不带，不拿展示串反推一个。 */
  actualNumber?: number
  previousNumber?: number
  consensusNumber?: number
  /** 来源名（`BLS` / `BEA` / `Fed`）。 */
  source: string
}>

/** 同一发布组里最近几次的读数：只用来给「这一期与上期的方向」做上下文，最多三条。 */
export type CalendarInterpretationHistoryRow = Readonly<{
  periodKey: string
  actual?: string
  previous?: string
}>

export type CalendarInterpretationEnvelope = Readonly<{
  /**
   * 原始数值（源给的、未按展示精度取整的那一位），只用于「正文引用的数有没有出处」。
   *
   * 2026-12-09 用户报的那类：「快照原始值是 76.43，展示串印成 76.4%，模型写 76.43 被判编造」。
   * 展示串是给读者看的，出处应当以原始值为准；两样都在，判据才既能接受 76.43 也能接受 76.4。
   * 缺席＝这条没有原始值（真实情况），不补 0。
   */
  numeric?: Readonly<{ actual?: number; consensus?: number; previous?: number }>
  event: Readonly<{
    key: string; title: string; country: string; importance: 'high' | 'medium' | 'low'
    period: string; releaseDate: string; releaseTime?: string; source: string
  }>
  /** 值只放展示串：源格式（`3.2%` / `165K`）本身是事实，不在这里换算。 */
  values: Readonly<{ actual?: string; previous?: string; consensus?: string }>
  /** 往期（最多 3 条，最近的在前）。为空就不带这个键，模型不该看到空数组当成「没有历史」。 */
  history?: readonly Readonly<{ period: string; actual?: string; previous?: string }>[]
}>

export const calendarInterpretationHistoryLimit = 3

export function buildCalendarInterpretationEnvelope(input: Readonly<{
  event: CalendarInterpretationEventFacts
  history: readonly CalendarInterpretationHistoryRow[]
}>): Readonly<{ envelope: CalendarInterpretationEnvelope; snapshotHash: string; evidenceScope: readonly string[] }> {
  const { event } = input
  const values = {
    ...(event.actual === undefined ? {} : { actual: event.actual }),
    ...(event.previous === undefined ? {} : { previous: event.previous }),
    ...(event.consensus === undefined ? {} : { consensus: event.consensus })
  }
  const numeric = {
    ...(event.actualNumber === undefined ? {} : { actual: event.actualNumber }),
    ...(event.consensusNumber === undefined ? {} : { consensus: event.consensusNumber }),
    ...(event.previousNumber === undefined ? {} : { previous: event.previousNumber })
  }
  const history = input.history
    .filter((row) => row.actual !== undefined || row.previous !== undefined)
    .slice(0, calendarInterpretationHistoryLimit)
    .map((row) => ({
      period: row.periodKey,
      ...(row.actual === undefined ? {} : { actual: row.actual }),
      ...(row.previous === undefined ? {} : { previous: row.previous })
    }))
  const envelope: CalendarInterpretationEnvelope = {
    event: {
      key: event.eventKey, title: event.title, country: event.country, importance: event.importance,
      period: event.periodKey, releaseDate: event.scheduledDate,
      ...(event.scheduledAt === undefined ? {} : { releaseTime: event.scheduledAt }),
      source: event.source
    },
    values,
    ...(numeric.actual === undefined && numeric.consensus === undefined && numeric.previous === undefined
      ? {} : { numeric }),
    ...(history.length === 0 ? {} : { history })
  }
  return {
    envelope,
    snapshotHash: createHash('sha256').update(JSON.stringify(envelope)).digest('hex'),
    // 依据范围只列**实际进了信封**的项：读者看到的「依据」不该包含没用上的字段。
    evidenceScope: [
      'event',
      ...(values.actual === undefined ? [] : ['actual']),
      ...(values.previous === undefined ? [] : ['previous']),
      ...(values.consensus === undefined ? [] : ['consensus']),
      ...(history.length === 0 ? [] : ['history'])
    ]
  }
}

/** 解读的输出语言跟读者界面走：中文界面给中文，英文界面给英文——一份行只服务一种语言。 */
export type CalendarInterpretationLocale = 'zh-CN' | 'en-US'

/**
 * 给写解读那只 bot 的**任务消息**（用户 2026-12-15：解读改走 DSH 丑牛）。
 *
 * 只放三样：**任务**（解读哪条发布）、**冻结读数**（信封 JSON，唯一事实来源）、
 * **交付形状**（纯文本、语言、事件名 · 期次）。
 *
 * **不写人设、不写写法**（用户 2026-12-06、Chief 2026-12-15）：从前的版本把「写 2 到 3 句、
 * 第 (3) 点必须写 what to watch next」写死在这里，等于用产品侧的一套写法压住每一只 bot，
 * 与它自己的 skill（`ox-macro-event-analysis` / `calendar-broadcast`）打架。已删。
 *
 * 两条消息：第一条是任务与交付形状，第二条是**纯 JSON 信封**（不掺一句话，取数的人可以直接
 * `JSON.parse`）。DSH 那一层把两条拼成一次发言发给 bot，不另讲一套格式。
 */
export function calendarInterpretationTaskMessages(
  envelope: CalendarInterpretationEnvelope,
  locale: CalendarInterpretationLocale
): readonly Readonly<{ role: 'user'; content: string }>[] {
  const { title, period } = envelope.event
  const subject = period.trim() === '' ? title : `${title} · ${period}`
  const header = locale === 'en-US'
    ? [
      'Task: interpret this macro data release for a reader of a market intelligence app.',
      `Event: ${subject}`,
      'Deliverable: the body only — plain text, English, no markdown, no heading, no commentary.',
      'The frozen readings below are the only source of facts.'
    ].join('\n')
    : [
      '任务：给一位市场情报读者解读这条宏观发布。',
      `事件：${subject}`,
      '交付：只给正文——纯文本，简体中文，不带 markdown、不带标题与前后说明。',
      '下面这份冻结读数是唯一事实来源。'
    ].join('\n')
  return [
    { role: 'user', content: header },
    { role: 'user', content: JSON.stringify(envelope) }
  ]
}
