/**
 * 搬迁转发壳（通用层）：殿薄索引实现已迁 `@platform/agent-hall/store/hallIndex`。
 *
 * 旧导出名与本产品的字段名（`zodiac`）保持原样，内部映射到平台通用形状（`actor`），
 * 旧调用方与真实库表都不改；主代理人闭集由能力注册表名册驱动（平台实现）。
 */
import type { DatabaseSync } from 'node:sqlite'

import {
  createHallIndex as createPlatformHallIndex,
  createHallIndexWriter as createPlatformHallIndexWriter,
  hallIndexPolicy,
  hallIndexWorkIdOf,
  type HallIndexEntry,
  type HallIndexKind,
  type HallIndexRow,
  type HallIndexState,
  type HallIndexWriteResult
} from '@platform/agent-hall/store/hallIndex'

export const zodiacHallPolicy = Object.freeze({
  table: hallIndexPolicy.table,
  states: hallIndexPolicy.states,
  zodiacs: hallIndexPolicy.actors,
  kinds: hallIndexPolicy.kinds
})

export type ZodiacHallState = HallIndexState
export type ZodiacHallZodiac = string
export type ZodiacHallKind = HallIndexKind

export type ZodiacHallEntry = Readonly<Omit<HallIndexEntry, 'actor'> & { zodiac: ZodiacHallZodiac }>
export type ZodiacHallRow = ZodiacHallEntry

function toPlatformEntry(entry: ZodiacHallEntry): HallIndexEntry {
  const { zodiac, ...rest } = entry
  return { ...rest, actor: zodiac }
}

function fromPlatformRow(row: HallIndexRow): ZodiacHallRow {
  const { actor, ...rest } = row
  return { ...rest, zodiac: actor }
}

export function createZodiacHall(database: DatabaseSync) {
  const hall = createPlatformHallIndex(database)
  return {
    record(entry: ZodiacHallEntry): void {
      hall.record(toPlatformEntry(entry))
    },
    list(filter: Readonly<{ zodiac?: ZodiacHallZodiac; kind?: ZodiacHallKind; limit?: number }> = {}): readonly ZodiacHallRow[] {
      return hall.list({
        ...(filter.zodiac === undefined ? {} : { actor: filter.zodiac }),
        ...(filter.kind === undefined ? {} : { kind: filter.kind }),
        ...(filter.limit === undefined ? {} : { limit: filter.limit })
      }).map(fromPlatformRow)
    },
    attemptsOf(objectKey: string, kind: ZodiacHallKind): readonly ZodiacHallRow[] {
      return hall.attemptsOf(objectKey, kind).map(fromPlatformRow)
    }
  }
}

export type ZodiacHall = ReturnType<typeof createZodiacHall>

/**
 * 一次工作在殿上的 **id**：`<zodiac>:<kind>:<objectKey>:<occurredAt>`，重做再加 `#<attempt>`。
 * 拼法唯一出处已随实现迁平台；这里只把产品的 `zodiac` 字段名映射给平台。
 */
export function zodiacHallWorkIdOf(input: Readonly<{
  zodiac: ZodiacHallZodiac
  kind: ZodiacHallKind
  objectKey: string
  occurredAt: string
  attempt?: number
}>): string {
  return hallIndexWorkIdOf({
    actor: input.zodiac,
    kind: input.kind,
    objectKey: input.objectKey,
    occurredAt: input.occurredAt,
    ...(input.attempt === undefined ? {} : { attempt: input.attempt })
  })
}

export type ZodiacHallWriteResult = HallIndexWriteResult

export type ZodiacHallWriter = Readonly<{
  record: (entry: ZodiacHallEntry, attempt?: number) => ZodiacHallWriteResult
}>

/** 跨库写入口（平台机制）：分析线只拿函数，不碰日历库连接；失败返回结果并记日志，不外抛。 */
export function createZodiacHallWriter(
  database: DatabaseSync | undefined,
  log?: (line: string) => void
): ZodiacHallWriter {
  const writer = createPlatformHallIndexWriter(database, log)
  return Object.freeze({
    record: (entry: ZodiacHallEntry, attempt?: number) => writer.record(toPlatformEntry(entry), attempt)
  })
}
