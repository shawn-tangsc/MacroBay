import type { DatabaseSync } from 'node:sqlite'

import type { CalendarInterpretationFailureCode } from './calendarEventInterpretationPolicy'
import type { CalendarInterpretationLocale } from './calendarEventInterpretationEnvelope'

/**
 * 解读的落库（R36 技术方案 §4，迁移 12）。
 *
 * 三条硬规矩：
 * - **只插不改，失败行例外**：`ready` 行是那一刻的账，重跑不该覆盖它；`failed` 只是标记不是证据，
 *   重试写成新一行（同一主键）是允许的，否则「可重试」永远撞唯一键。
 * - **一份行只服务一种语言**：主键带 `locale`。把中文解读端给英文读者，就是一种最显眼的错；
 *   语言变了重新生成一次，比展示错语言的文字便宜。
 * - **读的是「这一份数据」的行**：`data_key` 变了就是另一份数据，旧行留在库里作审计，不拿来顶。
 */
export type CalendarInterpretationRow = Readonly<{
  eventKey: string
  dataKey: string
  locale: CalendarInterpretationLocale
  state: 'ready' | 'failed'
  text?: string
  modelRef?: string
  generatedAt: string
  snapshotHash: string
  evidenceScope: readonly string[]
  failureCode?: CalendarInterpretationFailureCode
  /**
   * 推送给客户的那一份原文（标题 + 正文），推送成功那一刻落库（用户 2026-12-12）。
   * 抽屉第一块读它：与手机**逐字一致**，不是抽屉自己拼的第二份。没推成/没推过就没有这个键。
   */
  delivered?: Readonly<{ title: string; body: string }>
  /** 第几次生成（重生成 +1；老行/未指定是 1）。同一 (事件,数据指纹,语言) 的历史各占一行。 */
  generation?: number
}>

const table = 'mi_macro_calendar_event_interpretation'

type Row = Readonly<{
  event_key: string; data_key: string; locale: string; generation?: number | null; state: string; text: string | null
  delivered_json?: string | null
  model_ref: string | null; generated_at: string; snapshot_hash: string; evidence_scope_json: string
  failure_code: string | null
}>

function toRecord(row: Row): CalendarInterpretationRow {
  return {
    eventKey: row.event_key, dataKey: row.data_key, locale: row.locale as CalendarInterpretationLocale,
    generation: Number(row.generation ?? 1),
    state: row.state === 'ready' ? 'ready' : 'failed',
    ...(row.text === null ? {} : { text: row.text }),
    ...(row.model_ref === null ? {} : { modelRef: row.model_ref }),
    generatedAt: row.generated_at, snapshotHash: row.snapshot_hash,
    evidenceScope: JSON.parse(row.evidence_scope_json) as string[],
    ...(row.failure_code === null ? {} : { failureCode: row.failure_code as CalendarInterpretationFailureCode }),
    ...(row.delivered_json === null || row.delivered_json === undefined
      ? {} : { delivered: parseDelivered(row.delivered_json) })
  }
}

/** 落库的那一份推送原文：形状不对就当没有（不拿半份充数）。 */
function parseDelivered(raw: string): Readonly<{ title: string; body: string }> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return undefined
    const { title, body } = parsed as { title?: unknown; body?: unknown }
    if (typeof title !== 'string' || typeof body !== 'string') return undefined
    return Object.freeze({ title, body })
  } catch { return undefined }
}

/**
 * **记下客户收到的那一份原文**（用户 2026-12-12）：推送被受理之后调用，写进这一行。
 * 只更新（那一行必须已经是 ready）；行不在就什么都不做——不插新行、不造假。
 */
export function recordCalendarInterpretationDelivered(database: DatabaseSync, input: Readonly<{
  eventKey: string; dataKey: string; locale: CalendarInterpretationLocale
  title: string; body: string
  /** 第几版（重生成是新版）；不传就写这一份数据的最新一版。 */
  generation?: number
}>): void {
  const generation = input.generation ?? latestGenerationOf(database, input)
  if (generation === undefined) return
  database.prepare(`update ${table} set delivered_json = ?
    where event_key = ? and data_key = ? and locale = ? and generation = ? and state = 'ready'`)
    .run(JSON.stringify({ title: input.title, body: input.body }),
      input.eventKey, input.dataKey, input.locale, generation)
}

/** 这一份数据、这一种语言已经写到第几版（没有行返回 undefined）。 */
export function latestGenerationOf(database: DatabaseSync, input: Readonly<{
  eventKey: string; dataKey: string; locale: CalendarInterpretationLocale
}>): number | undefined {
  const row = database.prepare(`select max(generation) as generation from ${table}
    where event_key = ? and data_key = ? and locale = ?`)
    .get(input.eventKey, input.dataKey, input.locale) as { generation: number | null } | undefined
  return row?.generation === null || row?.generation === undefined ? undefined : Number(row.generation)
}

/** 下一次重生成该写第几版：已有最新版 +1；还没有就 1。 */
export function nextInterpretationGenerationOf(database: DatabaseSync, input: Readonly<{
  eventKey: string; dataKey: string; locale: CalendarInterpretationLocale
}>): number {
  return (latestGenerationOf(database, input) ?? 0) + 1
}

/** 这一份数据、这一种语言的那一行；没有就是没有（不拿别的 `data_key` 顶）。 */
export function readCalendarInterpretation(database: DatabaseSync, input: Readonly<{
  eventKey: string; dataKey: string; locale: CalendarInterpretationLocale
}>): CalendarInterpretationRow | undefined {
  const row = database.prepare(
    `select event_key, data_key, locale, generation, state, text, model_ref, generated_at, snapshot_hash, evidence_scope_json, failure_code, delivered_json
       from ${table} where event_key = ? and data_key = ? and locale = ?
       order by generation desc limit 1`
  ).get(input.eventKey, input.dataKey, input.locale) as Row | undefined
  return row === undefined ? undefined : toRecord(row)
}

/** 这条事件最近一次写下的行（任何 `data_key`）：详情要能说「之前生成过、但数据已经变了」。 */
export function readLatestCalendarInterpretation(database: DatabaseSync, input: Readonly<{
  eventKey: string; locale: CalendarInterpretationLocale
}>): CalendarInterpretationRow | undefined {
  const row = database.prepare(
    `select event_key, data_key, locale, generation, state, text, model_ref, generated_at, snapshot_hash, evidence_scope_json, failure_code, delivered_json
       from ${table} where event_key = ? and locale = ? order by generated_at desc limit 1`
  ).get(input.eventKey, input.locale) as Row | undefined
  return row === undefined ? undefined : toRecord(row)
}

/**
 * 写一行。`ready` 已存在时**不覆盖**（`where state = 'failed'`），失败行允许被这次结果替换。
 * 返回是否真的写入：调用方据此说「这次没有重写」还是「写了」。
 */
export function writeCalendarInterpretation(database: DatabaseSync, row: CalendarInterpretationRow): boolean {
  const result = database.prepare(
    `insert into ${table}
       (event_key, data_key, locale, generation, state, text, model_ref, generated_at, snapshot_hash, evidence_scope_json, failure_code)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(event_key, data_key, locale, generation) do update set
       state = excluded.state, text = excluded.text, model_ref = excluded.model_ref,
       generated_at = excluded.generated_at, snapshot_hash = excluded.snapshot_hash,
       evidence_scope_json = excluded.evidence_scope_json, failure_code = excluded.failure_code
     where ${table}.state = 'failed'`
  ).run(
    row.eventKey, row.dataKey, row.locale, row.generation ?? 1, row.state, row.text ?? null,
    row.modelRef ?? null, row.generatedAt, row.snapshotHash, JSON.stringify(row.evidenceScope),
    row.failureCode ?? null
  )
  return Number(result.changes) > 0
}
/**
 * **按事件键取已出稿的正文**（用户 2026-12-11）：播报拼行用这一处，只认 `ready`。
 *
 * 存储身份是标准表事件的 UUID（`cfaada183`），所以播报事件拿自己的 `eventKey` 直接问，
 * 不需要换算。取不到（没出稿 / 只有失败行 / 没有行）一律 `undefined`——调用方据此**不出现**
 * 任何占位，绝不写「解读生成中」。
 */
export function readReadyInterpretationText(database: DatabaseSync, input: Readonly<{
  eventKey: string; locale: CalendarInterpretationLocale
}>): string | undefined {
  try {
    const row = database.prepare(
      `select text from ${table} where event_key = ? and locale = ? and state = 'ready'
         order by generated_at desc limit 1`
    ).get(input.eventKey, input.locale) as { text: string | null } | undefined
    return typeof row?.text === 'string' && row.text.trim() !== '' ? row.text : undefined
  } catch {
    return undefined
  }
}
