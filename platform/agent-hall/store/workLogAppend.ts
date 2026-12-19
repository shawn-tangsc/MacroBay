/**
 * 殿工作记录的**单一写者实现**（通用层）：契约校验 → 占位清理 → 事务内插入。
 *
 * 调用方（产品/能力的装配）只负责把提交后的叫醒与流水接上；建表与旧表迁移在 `workLogStore`，
 * 这里只写一行历史形状记录。库里的 CHECK 是最后一道，这里先给出说得清的错误码。
 */
import type { DatabaseSync } from 'node:sqlite'

import { renderableDeclarationOf } from '../contracts/actorDeclarations'
import type { WorkLogActorPolicy } from '../contracts/actorRoster'
import {
  workLogStatusesOf,
  type WorkLogAppendedEntry,
  type WorkLogEntryInput
} from '../contracts/workLog'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '../read/workLogFacts'
import { insertWorkLogRow, workLogRowId } from './workLogStore'

/** 写一行历史形状记录后的结果：调用方据此叫醒读方与写流水。 */
export type AppendedWorkLogRow = Readonly<{
  seq: number
  id: string
  payloadSchemaVersion: number
  /** 是否是本次调用自己开的事务（外层事务里写时由外层提交后再叫醒）。 */
  ownTransaction: boolean
  /** 占位清理后的标题参数（流水行用归一后的值，空占位字段已删）。 */
  titleParams?: WorkLogEntryInput['titleParams']
}>

/**
 * 单一写者实现：校验 → 占位清理 → 自己在必要的事务里插入。
 *
 * 调用方（产品/能力的装配）只负责把提交后的叫醒与流水接上；建表、校验、插入、行身份
 * 只有这一份实现。库里的 CHECK 是最后一道，这里先给出说得清的错误码。
 */
export function appendWorkLogEntry(
  database: DatabaseSync,
  policy: WorkLogActorPolicy,
  entry: WorkLogEntryInput
): AppendedWorkLogRow {
  validateAppendEntry(entry, policy)
  // 占位不进库：summary/titleParams 里出现固定占位或空串时，删掉该字段、记进
  // payload.completeness，由渲染层兜底说「没有记录内容」——不拿系统拼句冒充内容。
  const missing: Array<'object' | 'summary' | 'evidence'> = []
  let titleParams = entry.titleParams
  let payload = entry.payload
  const objectValue = titleParams?.object
  if (typeof objectValue === 'string' && (objectValue.trim() === '' || objectValue === WORK_LOG_OBJECT_UNAVAILABLE)) {
    const { object: _dropped, ...rest } = titleParams as Record<string, unknown>
    titleParams = Object.freeze(rest) as typeof entry.titleParams
    missing.push('object')
  }
  // 只挡字符串占位：`summary` 在日报那一行是计数结构（`{newsItems, macroItems, …}`），
  // 把它按「非字符串＝空」丢掉会把真实内容删掉。
  const summaryValue = payload?.summary
  if (typeof summaryValue === 'string') {
    const text = summaryValue
    if (text.trim() === '' || text.includes(WORK_LOG_OBJECT_UNAVAILABLE) || text.includes(WORK_LOG_SUMMARY_UNAVAILABLE)) {
      const { summary: _dropped, ...rest } = payload as Record<string, unknown>
      payload = Object.freeze(rest)
      missing.push('summary')
    }
  }
  if ((entry.detailRef === undefined || Object.keys(entry.detailRef).length === 0) && !missing.includes('evidence')) missing.push('evidence')
  if (missing.length > 0) {
    payload = Object.freeze({ ...(payload ?? {}), completeness: Object.freeze([...missing]) })
  }
  const normalized: WorkLogEntryInput = {
    ...entry,
    ...(titleParams === undefined ? {} : { titleParams }),
    ...(payload === undefined ? {} : { payload })
  }
  const declaration = renderableDeclarationOf(entry.actorKey)
  const id = workLogRowId(entry.workKey, entry.revision)

  const ownTransaction = !database.isTransaction
  if (ownTransaction) database.exec('begin immediate')
  let seq: number
  try {
    seq = insertWorkLogRow(database, {
      workKey: entry.workKey,
      revision: entry.revision,
      actorKey: entry.actorKey,
      occurredAt: entry.occurredAt,
      recordedAt: entry.recordedAt,
      eventKind: entry.eventKind,
      status: entry.status,
      titleKey: entry.titleKey,
      payloadSchemaVersion: declaration.payloadSchemaVersion,
      ...(entry.moduleId === undefined ? {} : { moduleId: entry.moduleId }),
      ...(entry.triggerRuleId === undefined ? {} : { triggerRuleId: entry.triggerRuleId }),
      ...(normalized.titleParams === undefined ? {} : { titleParams: normalized.titleParams }),
      ...(normalized.detailRef === undefined ? {} : { detailRef: normalized.detailRef }),
      ...(normalized.payload === undefined ? {} : { payload: normalized.payload })
    })
    if (ownTransaction) database.exec('commit')
  } catch (error) {
    if (ownTransaction) {
      try {
        database.exec('rollback')
      } catch {
        /* 保留原始失败 */
      }
    }
    throw error
  }
  return Object.freeze({
    seq,
    id,
    payloadSchemaVersion: declaration.payloadSchemaVersion,
    ownTransaction,
    ...(titleParams === undefined ? {} : { titleParams })
  })
}

/**
 * 一次写入的契约校验。**库里的 CHECK 是最后一道**，这里先给出说得清的错误码：
 * 写点接错人、拿别只的标题键、状态与类别不配对，都应该在写之前就炸出名字。
 */
function validateAppendEntry(entry: WorkLogEntryInput, policy: WorkLogActorPolicy): void {
  // 可写性归名册（小弟也能写）；不在名册的角色连声明都不用看就拒。
  if (!policy.isWritable(entry.actorKey)) throw new Error(`work-log-actor-not-in-roster:${entry.actorKey}`)
  // 未注册声明不拒写：可写性由名册判；这里只校验「有声明时它声明过的东西」。
  const declaration = renderableDeclarationOf(entry.actorKey)
  // 未启用的两只没有写点：有人给它们写行就是写点接错了。
  if (!declaration.enabled) throw new Error(`work-log-actor-disabled:${entry.actorKey}`)
  if (typeof entry.workKey !== 'string' || entry.workKey.trim() === '') throw new Error('work-log-work-key-missing')
  if (!Number.isInteger(entry.revision) || entry.revision < 1) throw new Error(`work-log-revision-invalid:${entry.revision}`)
  // 这只登记了哪几类事件：登记表是「它会写什么」的唯一出处，写别类就是接错线。
  if (!declaration.eventKinds.includes(entry.eventKind)) {
    throw new Error(`work-log-actor-kind-undeclared:${entry.actorKey}:${entry.eventKind}`)
  }
  // 状态必须属于这一类事件（库里的 CHECK 与这里同源）。
  if (!workLogStatusesOf(entry.eventKind).includes(entry.status)) {
    throw new Error(`work-log-status-kind-mismatch:${entry.eventKind}:${entry.status}`)
  }
  // 规则触发必须说清是哪条规则；AI 动作可空。
  if (entry.eventKind === 'rule-trigger' && (entry.triggerRuleId ?? '').trim() === '') {
    throw new Error(`work-log-trigger-rule-missing:${entry.workKey}`)
  }
  // 行标题只许用这只登记过的键：写句子、或抄别只的键都不行（可见文案零字面量）。
  if (typeof entry.titleKey !== 'string' || entry.titleKey === '') {
    throw new Error(`work-log-title-key-missing:${entry.actorKey}`)
  }
  if (!declaration.titleKeys.includes(entry.titleKey)) {
    throw new Error(`work-log-title-key-undeclared:${entry.actorKey}:${entry.titleKey}`)
  }
  requireUtcInstant(entry.occurredAt, 'occurred-at')
  requireUtcInstant(entry.recordedAt, 'recorded-at')
}

/**
 * 时刻必须是 `Date.prototype.toISOString()` 的形状：倒序索引与游标比较都靠字符串直接比，
 * 混进无毫秒或本地时区字符串会让排序出错；读者看不见的记账一律 UTC。
 */
function requireUtcInstant(value: string, field: string): void {
  if (typeof value !== 'string' || value === '') throw new Error(`work-log-${field}-missing`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new Error(`work-log-${field}-not-utc:${value}`)
  }
}
