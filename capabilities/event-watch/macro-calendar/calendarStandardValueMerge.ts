import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from './marketCalendarStandardTable'
import { hashIncomingValues, recordCalendarValueRevision } from './marketCalendarValueRevisionAudit'
import type { CalendarMergeDecision, CalendarValueField } from './marketCalendarValueRevisionAudit'
import type { CalendarReleaseStatus } from './marketCalendarStandardTable'

/**
 * **值合并的唯一单元**：字段级判定 → 写审计。采集双写与补值都调这里，不许各写一份。
 *
 * 为什么必须只有这一处（架构师 2026-11-25）：补值原来自己 `update … set values_json = ?` 并
 * 手写一条审计，等于第二个写入口——它整块替换 `values_json`，会把同行的 `previous` / `consensus`
 * 一起抹掉（正是采集路径修过的那个缺陷），而且 `keep:*` 那些「为什么没写」的证据在这个入口里
 * 无处可留。判定与审计搬到这里之后，两个调用方只剩各自的写语句不同。
 *
 * 三条规则**逐条与采集路径原来的实现一致**，改动这个文件等于改全部写入方的口径：
 * - 源没给/空串 → `keep:absent-in-source`（不清空已有值）；
 * - 实际值 0 且**未发布** → `keep:placeholder-zero`（占位零不是真值）；
 * - 0 且已有非空值 → `keep:zero-does-not-overwrite`（真 0 不许盖掉已有的数）；其余 → `write`。
 */
export type CalendarStandardValueMergeInput = Readonly<{
  database: DatabaseSync
  providerId: string
  sourceEventId: string
  parserVersion: string
  observedAt: string
  /** 目标身份四段：审计按它取旧值（不是按源内发布 id——跨源写同一格时那个找不到）。 */
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string }>
  incoming: Readonly<{ actual?: string; previous?: string; consensus?: string }>
  /** 合并判据要用**这一行已有**的值；不传就按目标身份现读一次。 */
  existingValues?: Readonly<Partial<Record<CalendarValueField, string>>>
  status?: CalendarReleaseStatus
  /**
   * 这一笔只带哪些字段。缺省三个都算（采集路径三字段齐给）。
   * 补值只给 `actual`：若也说 `previous`，就会给每一行补一条 `keep:absent-in-source` 的
   * 「拒绝覆盖」证据——那是噪声，不是审计（值根本没打算改）。
   */
  fields?: readonly CalendarValueField[]
  onError?: (message: string) => void
}>

export type CalendarStandardValuePlan = Readonly<{
  values: Readonly<{ actual?: string; previous?: string; consensus?: string }>
  /** 只有拿到这一期的实际值才算有值（只有前值/预期一律 missing）。 */
  valueState: 'present' | 'missing'
  decisions: Readonly<Record<CalendarValueField, CalendarMergeDecision>>
  priorValues: Readonly<Partial<Record<CalendarValueField, string>>>
}>

/** 调用方已经按「写入后」的目标身份算好身份时用：先算出值与判决，写完之后再补审计。 */
export type CalendarStandardValueAuditInput = Readonly<{
  database: DatabaseSync
  providerId: string
  sourceEventId: string
  parserVersion: string
  observedAt: string
  /** 审计要记的**落库身份**（转正之后可能是新码）。 */
  identity: Readonly<{ countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string }>
  incoming: Readonly<{ actual?: string; previous?: string; consensus?: string }>
  plan: CalendarStandardValuePlan
  /** 与 plan 的 `fields` 一致：审计只覆盖这一笔真正打算动的字段。 */
  fields?: readonly CalendarValueField[]
  onError?: (message: string) => void
}>

/** 一格的合并判定（值 + 为什么）。规则与原 `writableActual`/`writableValue` 逐条一致。 */
export function decideMerge(
  field: CalendarValueField,
  incoming: string | undefined,
  existing: string | undefined,
  status: CalendarReleaseStatus | undefined
): Readonly<{ value?: string; decision: CalendarMergeDecision }> {
  if (incoming === undefined || incoming.trim() === '') return { decision: 'keep:absent-in-source' }
  if (field === 'actual' && isZeroValue(incoming) && status !== undefined
    && status !== 'published' && status !== 'unknown') return { decision: 'keep:placeholder-zero' }
  if (isZeroValue(incoming) && existing !== undefined && existing.trim() !== '') {
    return { decision: 'keep:zero-does-not-overwrite' }
  }
  /**
   * 值没变也是 `write`：**去重不在这一层**（Chief 2026-12-09）。这里只说「这一笔要不要把值写进去」；
   * 「同一条修订要不要再记一行」由 `recordCalendarValueRevision` 按**这一格上一条修订**判，
   * 那样连 `keep:*` / `conflict:*` 的重复也一并挡掉，而且能更新 `last_seen_at`。
   */
  return { value: incoming, decision: 'write' }
}

function isZeroValue(value: string): boolean {
  const normalized = value.trim().replace(/[%+]/gu, '').replace(/,[\d]+$/u, '')
  if (normalized === '') return false
  const number = Number(normalized)
  return Number.isFinite(number) && number === 0
}

function readValuesJson(database: DatabaseSync, identity: CalendarStandardValueMergeInput['identity']): Readonly<Partial<Record<CalendarValueField, string>>> {
  const row = database.prepare(`select values_json from ${calendarStandardTablePolicy.eventsTable}
    where country_code = ? and metric_key = ? and period_key = ? and first_scheduled_date = ? limit 1`)
    .get(identity.countryCode, identity.metricKey, identity.periodKey, identity.firstScheduledDate) as { values_json?: string } | undefined
  if (row?.values_json === undefined) return {}
  try {
    const parsed = JSON.parse(row.values_json) as Record<string, unknown>
    const read = (field: CalendarValueField) => typeof parsed[field] === 'string' ? parsed[field] as string : undefined
    return {
      ...(read('actual') === undefined ? {} : { actual: read('actual') }),
      ...(read('previous') === undefined ? {} : { previous: read('previous') }),
      ...(read('consensus') === undefined ? {} : { consensus: read('consensus') })
    }
  } catch {
    return {}
  }
}

/**
 * 第一阶段：算出这一格要写什么、为什么（不落审计——审计要在写完拿得到落库身份时再补）。
 *
 * `existingValues` 由调用方给：采集路径给的是「按源内 id 找到的那一行」，补值给的是目标行本身。
 */
export function planCalendarStandardValueMerge(input: CalendarStandardValueMergeInput): CalendarStandardValuePlan {
  const existingValues = input.existingValues ?? readValuesJson(input.database, input.identity)
  // 审计的「改前」按目标身份取：跨源写同一格时按源内 id 找不到，before 会记成 null（说假话）。
  const priorValues = readValuesJson(input.database, input.identity)
  const fields = input.fields ?? (['actual', 'previous', 'consensus'] as const)
  const decided = (field: CalendarValueField) => field === 'actual'
    ? decideMerge('actual', input.incoming.actual, existingValues.actual, input.status)
    : field === 'previous'
      ? decideMerge('previous', input.incoming.previous, existingValues.previous, undefined)
      : decideMerge('consensus', input.incoming.consensus, existingValues.consensus, undefined)
  const decisions = {
    actual: decided('actual'),
    previous: decided('previous'),
    consensus: decided('consensus')
  } as const
  const values = {
    ...(!fields.includes('actual') || decisions.actual.value === undefined ? {} : { actual: decisions.actual.value }),
    ...(!fields.includes('previous') || decisions.previous.value === undefined ? {} : { previous: decisions.previous.value }),
    ...(!fields.includes('consensus') || decisions.consensus.value === undefined ? {} : { consensus: decisions.consensus.value })
  }
  return {
    values,
    valueState: values.actual === undefined ? 'missing' : 'present',
    decisions: { actual: decisions.actual.decision, previous: decisions.previous.decision, consensus: decisions.consensus.decision },
    priorValues
  }
}

/**
 * 第二阶段：写来源审计（值真的变了或拒绝覆盖才写一行）。**自己 catch 自己**——审计写失败不许把
 * 已经成功的标准行写入变成失败；反过来也不写行就没有审计。
 */
export function recordCalendarStandardValueAudit(input: CalendarStandardValueAuditInput): void {
  try {
    const incomingHash = hashIncomingValues({ actual: input.incoming.actual, previous: input.incoming.previous, consensus: input.incoming.consensus })
    for (const field of input.fields ?? (['actual', 'previous', 'consensus'] as const)) {
      const decision = input.plan.decisions[field]
      if (decision === 'keep:absent-in-source' && input.plan.priorValues[field] === undefined) continue
      recordCalendarValueRevision(input.database, {
        countryCode: input.identity.countryCode === 'USA' ? 'US' : input.identity.countryCode,
        metricKey: input.identity.metricKey, periodKey: input.identity.periodKey,
        firstScheduledDate: input.identity.firstScheduledDate, field,
        valueBefore: input.plan.priorValues[field] ?? null,
        // 判决只说出「写没写」；真正写进去的值在 `plan.values` 里。
        valueAfter: decision === 'write' ? (input.plan.values[field] ?? null) : null,
        decision, providerId: input.providerId, sourceEventId: input.sourceEventId,
        parserVersion: input.parserVersion, observedAt: input.observedAt, incomingHash
      })
    }
  } catch (error) {
    input.onError?.(`价值修订审计写入失败：${(error as Error)?.message ?? 'unknown'}`)
  }
}
