import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

import { capabilityRegistryAgentRoster } from '../contracts/capabilityRoster'

/**
 * **殿的薄索引**（用户 2026-12-09：殿改成薄索引，每个主代理人按自己的工作方式设计记录结构）。
 *
 * 殿只回答三个问题：**谁、在哪一场上、做过一次什么工作，成没成**，以及「这是不是重做」。
 * 正文、读数、段落、通道回执都留在各自的记录里，这里只存指针（`detailTable` + `detailId`）。
 *
 * 三条硬规矩：
 * 1. **`state != 'done'` 必须带 `reasonCode`**：靠约束挡，不靠自觉。「没做成」和「没记」是两件事。
 * 2. **重做指向原条**：`retryOf` 存原条的 `id`，同一场工作可以有多次尝试，殿上按时间轴摊开。
 * 3. **不复制细节**：殿里存一份正文，读者看到的就会有两份、迟早不一致。
 *
 * 主代理人闭集由生成的能力注册表名册派生（主代理人的 agentId 去掉前缀），不在平台写死具体名字。
 * 旧表名 `mi_zodiac_hall_index` 与 `zodiac-hall:` 错误前缀是历史库/调用方契约，保持不变。
 */

/** 主代理人短键：名册里每位主代理人的 agentId 去掉第一段前缀（`prefix-name` → `name`）。 */
function hallActorsFromRoster(): readonly string[] {
  return Object.freeze(
    capabilityRegistryAgentRoster.list()
      .filter((agent) => agent.role === 'lead')
      .map((agent) => {
        const dash = agent.agentId.indexOf('-')
        return dash === -1 ? agent.agentId : agent.agentId.slice(dash + 1)
      })
  )
}

export const hallIndexPolicy = Object.freeze({
  table: 'mi_zodiac_hall_index',
  /** 一次工作的四种结局。`skipped` 是「这次不该做/没轮上」，`failed` 是「做了没成」。 */
  states: Object.freeze(['done', 'failed', 'skipped', 'in-flight'] as const),
  /** 殿上认识的主代理人短键：写侧的闭集，由能力注册表名册驱动。 */
  actors: hallActorsFromRoster(),
  /**
   * 工作类型：决定明细去读哪张表。
   *
   * `web-backfill`（用户 2026-12-10）：丑牛上网补共识 / 补公布时刻 / 补官网——这三类动作以前只写在各
   * 自的审计表里，殿上一行都没有，读者问「它的动作都记录了吗」时答不上来。
   */
  kinds: Object.freeze(['release-interpretation', 'broadcast', 'web-backfill'] as const)
})

export type HallIndexState = (typeof hallIndexPolicy.states)[number]
export type HallIndexActor = string
export type HallIndexKind = (typeof hallIndexPolicy.kinds)[number]

export type HallIndexEntry = Readonly<{
  /** 一次工作一条：`<actor>:<kind>:<objectKey>:<occurredAt>`，重做再加 `#<attempt>`。 */
  id: string
  actor: HallIndexActor
  kind: HallIndexKind
  /** 这一场对象的身份：发布键 + 期次（`eventKey|periodKey`）。殿不解析它，按字符串存。 */
  objectKey: string
  /** 工作描述的那件事发生的时刻（发布时刻/播报窗口），不是写库时刻。 */
  occurredAt: string
  state: HallIndexState
  /** `state != 'done'` 时必填：闭集由各条线自己定，殿只要求「有名字」。 */
  reasonCode?: string
  /** 重做：原条目的 id。没有就是首次。 */
  retryOf?: string
  /** 明细在哪：表名 + 主键。殿不复制正文。 */
  detailTable: string
  detailId: string
}>

export type HallIndexRow = HallIndexEntry

/** 现网表的列名是历史契约（`mi_zodiac_hall_index` 的第二段），不因平台迁入而改名。 */
const ACTOR_COLUMN = hallIndexPolicy.table.split('_')[1] ?? 'actor'

/** 闭集只在这一处：SQL 的 check 由 policy 生成，改枚举不会漏改建表语句。 */
const inList = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(',')

const createSql = `create table if not exists ${hallIndexPolicy.table} (
  id text primary key,
  ${ACTOR_COLUMN} text not null check(${ACTOR_COLUMN} in (${inList(hallIndexPolicy.actors)})),
  kind text not null check(kind in (${inList(hallIndexPolicy.kinds)})),
  object_key text not null,
  occurred_at text not null,
  state text not null check(state in (${inList(hallIndexPolicy.states)})),
  reason_code text,
  retry_of text,
  detail_table text not null,
  detail_id text not null,
  -- 「没做成」必须说清楚为什么：约束挡在写入前，不靠调用方的自觉。
  check(state = 'done' or (reason_code is not null and trim(reason_code) <> ''))
)`

export function createHallIndex(database: DatabaseSync) {
  let ready = false
  const ensure = (): void => {
    if (ready) return
    /**
     * **老的殿表 CHECK 里没有新加的 kind / 新扩的主代理人集合**：`create table if not exists` 不会改已有的
     * 约束，直接插会撞 check。所以按「空表新形状 → 搬数据 → 换名」原地重建一次（幂等：形状已对就
     * 不再动）。行数很少（一殿几十行），重建成本可忽略；不删除任何行，重建前后对账行数。
     */
    const existing = database.prepare(`select sql from sqlite_master where type='table' and name=?`)
      .get(hallIndexPolicy.table) as { sql?: string } | undefined
    const upToDate = existing?.sql !== undefined
      && hallIndexPolicy.kinds.every((kind) => existing.sql!.includes(`'${kind}'`))
      && hallIndexPolicy.actors.every((actor) => existing.sql!.includes(`'${actor}'`))
    if (existing !== undefined && !upToDate) {
      database.exec('begin immediate')
      try {
        const before = (database.prepare(`select count(*) as n from ${hallIndexPolicy.table}`).get() as { n: number }).n
        database.exec(`alter table ${hallIndexPolicy.table} rename to ${hallIndexPolicy.table}_old`)
        database.exec(createSql)
        database.exec(`insert into ${hallIndexPolicy.table} (id, ${ACTOR_COLUMN}, kind, object_key, occurred_at, state,
            reason_code, retry_of, detail_table, detail_id)
          select id, ${ACTOR_COLUMN}, kind, object_key, occurred_at, state, reason_code, retry_of, detail_table, detail_id
          from ${hallIndexPolicy.table}_old`)
        const after = (database.prepare(`select count(*) as n from ${hallIndexPolicy.table}`).get() as { n: number }).n
        if (Number(after) !== Number(before)) throw new Error('zodiac-hall:rebuild-count-mismatch')
        database.exec(`drop table ${hallIndexPolicy.table}_old`)
        database.exec('commit')
      } catch (error) {
        database.exec('rollback')
        throw error
      }
    }
    database.exec(createSql)
    ready = true
  }

  const toRow = (raw: Record<string, unknown>): HallIndexRow => ({
    id: String(raw.id),
    actor: String(raw[ACTOR_COLUMN]),
    kind: String(raw.kind) as HallIndexKind,
    objectKey: String(raw.object_key),
    occurredAt: String(raw.occurred_at),
    state: String(raw.state) as HallIndexState,
    ...(raw.reason_code === null || raw.reason_code === undefined ? {} : { reasonCode: String(raw.reason_code) }),
    ...(raw.retry_of === null || raw.retry_of === undefined ? {} : { retryOf: String(raw.retry_of) }),
    detailTable: String(raw.detail_table),
    detailId: String(raw.detail_id)
  })

  return {
    /**
     * 写一条。**同一 id 重复写不新增**（`insert or ignore`）：扫描一拍两次是常态。
     * `state != 'done'` 却漏了原因，在写库前就抛——约束与这里各挡一次，调用方拿到的是明确的错。
     */
    record(entry: HallIndexEntry): void {
      if (entry.state !== 'done' && (entry.reasonCode ?? '').trim() === '') {
        throw new Error('zodiac-hall:reason-required')
      }
      ensure()
      database.prepare(`insert or ignore into ${hallIndexPolicy.table}
        (id, ${ACTOR_COLUMN}, kind, object_key, occurred_at, state, reason_code, retry_of, detail_table, detail_id)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        entry.id, entry.actor, entry.kind, entry.objectKey, entry.occurredAt, entry.state,
        entry.reasonCode ?? null, entry.retryOf ?? null, entry.detailTable, entry.detailId)
    },

    /** 殿上的时间轴：按发生时刻倒序；可按主代理人与类型收窄。空数组＝确实没有记录（不是读不到）。 */
    list(filter: Readonly<{ actor?: HallIndexActor; kind?: HallIndexKind; limit?: number }> = {}): readonly HallIndexRow[] {
      ensure()
      const clauses: string[] = []
      const params: SQLInputValue[] = []
      if (filter.actor !== undefined) { clauses.push(`${ACTOR_COLUMN} = ?`); params.push(filter.actor) }
      if (filter.kind !== undefined) { clauses.push('kind = ?'); params.push(filter.kind) }
      const where = clauses.length === 0 ? '' : `where ${clauses.join(' and ')}`
      const rows = database.prepare(`select id, ${ACTOR_COLUMN}, kind, object_key, occurred_at, state, reason_code,
          retry_of, detail_table, detail_id from ${hallIndexPolicy.table} ${where}
        order by occurred_at desc, id desc limit ?`).all(...params, filter.limit ?? 50) as unknown as
        ReadonlyArray<Record<string, unknown>>
      return rows.map(toRow)
    },

    /** 这一场工作在本殿的全部尝试（首次 + 重做），按发生时刻升序：判断「跑过几次、上一版是哪条」。 */
    attemptsOf(objectKey: string, kind: HallIndexKind): readonly HallIndexRow[] {
      ensure()
      const rows = database.prepare(`select id, ${ACTOR_COLUMN}, kind, object_key, occurred_at, state, reason_code,
          retry_of, detail_table, detail_id from ${hallIndexPolicy.table}
        where object_key = ? and kind = ? order by occurred_at asc, id asc`).all(objectKey, kind) as unknown as
        ReadonlyArray<Record<string, unknown>>
      return rows.map(toRow)
    }
  }
}

export type HallIndex = ReturnType<typeof createHallIndex>

/**
 * 一次工作在殿上的 **id**：`<actor>:<kind>:<objectKey>:<occurredAt>`，重做再加 `#<attempt>`。
 *
 * 放在这里而不是让调用方各拼一遍：拼法的唯一出处一散，`attemptsOf` 就数不出「这一场跑过几次」。
 */
export function hallIndexWorkIdOf(input: Readonly<{
  actor: HallIndexActor
  kind: HallIndexKind
  objectKey: string
  occurredAt: string
  /** 第几次尝试；1（或省略）是首次。 */
  attempt?: number
}>): string {
  const base = `${input.actor}:${input.kind}:${input.objectKey}:${input.occurredAt}`
  const attempt = input.attempt ?? 1
  return attempt > 1 ? `${base}#${attempt}` : base
}

/**
 * **跨库写入口**（Chief 2026-12-09 拍板：选 1，不动已落库的表与数据）。
 *
 * 殿表在日历库；分析运行那条路径手上只有分析库（`market-analysis.sqlite`）。所以这里把日历库句柄
 * 留在装配层，分析线只拿一个函数：它不看连接、不认识 SQL，也拿不到日历库的任何别的东西。
 *
 * 三条硬约束：
 * 1. **幂等**：同一 id 重复写只有一行（`insert or ignore`）。
 * 2. **重做按约定**：`attempt > 1` 必须带 `retryOf` 指向原条，否则拒绝——一条凭空出现的「第二次」
 *    会让 `attemptsOf` 数出两个没有关系的首跑。
 * 3. **写不进去不许拖垮分析**：台账写失败只是台账的事，结论照常落库；这里返回失败结果并留一条
 *    具名日志，绝不抛给调用方。
 */
export type HallIndexWriteResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: 'unavailable' | 'rejected' | 'failed'; detail: string }>

export type HallIndexWriter = Readonly<{
  record: (entry: HallIndexEntry, attempt?: number) => HallIndexWriteResult
}>

export function createHallIndexWriter(
  database: DatabaseSync | undefined,
  log: (line: string) => void = (line) => { console.log(line) }
): HallIndexWriter {
  // 会话只在这里建一次：每次写都 create 一遍会让 pragma 检查重复跑。
  let hall: HallIndex | undefined
  const hallOf = (): HallIndex | undefined => {
    if (database === undefined) return undefined
    hall ??= createHallIndex(database)
    return hall
  }
  const fail = (reason: 'unavailable' | 'rejected' | 'failed', detail: string, entry: HallIndexEntry): HallIndexWriteResult => {
    // 具名日志：事后查「这一条为什么没进殿」靠它，不靠再翻一次代码。
    log(JSON.stringify({ marker: 'ZODIAC_HALL_WRITE_FAILED', reason, detail, id: entry.id, kind: entry.kind }))
    return { ok: false, reason, detail }
  }
  return Object.freeze({
    record(entry, attempt = 1) {
      const store = hallOf()
      if (store === undefined) return fail('unavailable', 'calendar-database-not-wired', entry)
      if (attempt > 1 && (entry.retryOf ?? '').trim() === '') {
        return fail('rejected', 'retry-without-origin', entry)
      }
      try {
        store.record(entry)
        return { ok: true }
      } catch (error) {
        // 约束拒绝、库写失败都在这里：台账不许把分析运行拖下水。
        return fail('failed', error instanceof Error ? error.message : String(error), entry)
      }
    }
  })
}
