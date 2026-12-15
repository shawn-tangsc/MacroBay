import type { DatabaseSync } from 'node:sqlite'

import { marketCalendarPublicPolicy } from '../../../contracts/macro/marketCalendarQueryContracts'
import { calendarStandardTablePolicy } from './marketCalendarStandardTable'

/**
 * **建表与迁移**（从 `marketCalendarStandardTable` 抽出，2026-11-18 体积门禁）。
 *
 * 为什么要抽：那个文件过了 500 行硬线。但**写入那条语句与它的守卫不抽**——`upsertCalendarStandardRow`
 * 是唯一写入口，单一写入口是**不变量**，体积是另一回事，不能为了行数把它切开。
 */
export function ensureCalendarStandardTables(database: DatabaseSync): void {
  const { eventsTable, unmappedTable } = calendarStandardTablePolicy
  database.exec(`
    create table if not exists ${eventsTable} (
      country_code text not null,
      metric_key text not null,
      period_key text not null,
      scheduled_date text not null,
      first_scheduled_date text not null,
      scheduled_at text,
      time_precision text not null check(time_precision in ('minute', 'date')),
      status text not null default 'unknown' check(status in (${marketCalendarPublicPolicy.releaseStatuses.map((status: string) => `'${status}'`).join(', ')})),
      identity_kind text not null default 'code' check(identity_kind in ('code', 'source')),
      source_label text,
      -- **源给的英文原文名**（迁移 18）：源对同一件事发了中文名、英文名两条，库里合并成一行后
      -- 中文那条做显示名，英文那条不能丢——英文读者搜 New York Fed 还得命中。这一列只进
      -- 搜索命中列，不覆盖显示名（与读取层英文全称槽位同一语义）。
      source_label_en text,
      series_id text,
      -- 源给的档（不可采用，只作源侧证据：官方源一律写 high）。
      importance text check(importance in ('high', 'medium', 'low')),
      -- 我们判的档（R44 S1）：按 辖区 × 族 查表得出，可空；NULL 就是未分级（不是低）。
      importance_grade text check(importance_grade in ('high', 'medium', 'low')),
      value_state text check(value_state in ('present', 'missing')),
      row_kind text not null default 'release' check(row_kind in ('release', 'estimate')),
      -- **这一行是什么**（经济数据 / 金融事件 / 央行活动）。写入时知道，以前没存，读侧只能靠
      -- metric_key 前缀猜——423 行上游 ID 数组因此全被猜成「经济指标」（2026-11-16 查实）。
      -- 空值＝还没回填（迁移 16 会补），读侧此时退回前缀规则。
      event_type text check(event_type in ('economic-indicator', 'financial-event', 'central-bank-activity')),
      -- **这一期发布过几次**（同身份跨来源合并后仍要保留这个数）：二读被当成初值是另一类错，
      -- 合并了却不显示次数＝把「改过数据」藏起来。默认 1，合并迁移会按组写入真实次数。
      release_count integer not null default 1,
      -- **这一期的每一次排期**（JSON 数组，ISO 日期/时刻）：二读/三读被合并成一行后，
      -- 读者仍要能点开看到「第 1 次 11-25、第 2 次 12-23」——只给次数等于把细节藏了。
      release_dates_json text,
      values_json text not null,
      -- **数值列**（架构师 2026-11-21 方案 §1）：一列 JSON，存状态 + 单位 + 三个值 + 各自小数位。
      -- 可空；旧行 NULL = 数值未记录，不是 0。展示仍读 values_json，计算只读这一列。
      numeric_json text,
      source_provider_id text not null,
      -- 这一行的值被哪些来源写过值（迁移 27，JSON 数组、append-only 并集）：
      -- source_provider_id 是 last-write-wins（值本来就是 json_patch 合并写进去的），
      -- 「最后写者」不等于「这些数是谁给的」。标记（「市场 · 未验证」）必须按**集合**判，
      -- 而且方向是粘性的：只要有一个市场源写过值，就永不回到「已核验」。
      value_source_providers text not null default '[]',
      source_event_id text not null,
      -- **源内发布 id**（架构师 2026-11-21 批 (b)）：判别「同一发布改了排期」与「同期的第二次真实发布」
      -- 的唯一依据。可空：旧行为 NULL。
      source_release_id text,
      parser_version text not null,
      observed_at text not null,
      first_seen_at text not null,
      -- **数据自身的观测时刻**（源说这条值是什么时候的）与 observed_at（我们写入的时刻）分开：
      -- 覆盖判定按这一列比。混用会让「用 11-12 的数据、在 11-16 写入」按写入时刻赢，
      -- 把官方刚写的值盖成三天前的旧值。
      data_observed_at text,
      first_published_actual text,
      first_published_previous text,
      primary key(country_code, metric_key, period_key, first_scheduled_date)
    );
    -- **日历只读视图**：一个入口，条件写在这里，不靠每个调用点记得加。
    -- 同表两种行时，「每处都记得 where」是不可靠的：漏一处，估算就混进日历，而且图上看不出来。
    drop view if exists ${calendarStandardTablePolicy.releasesView};
    -- **视图不是修数据的地方**：它只回答「哪些行是发布」，不做身份去重、不做折叠。
    -- 曾经加过一条「同一期有值时折掉空行」的规则，结果藏掉了真实的行：密歇根 12-18 的终值
    -- （与 12-04 初值同期、各自都是真发布）、官方时薪 11-06（日期冲突的一方，折掉等于把冲突
    -- 藏起来）、消费者信贷的未来发布（日报「接下来」直接看不见）。今天藏空行，明天就会藏
    -- 有值的第二次发布——所以规则撤掉，收口交给写入端（同一 provider + 同一 source_event_id）。
    create view ${calendarStandardTablePolicy.releasesView} as
      select * from ${eventsTable} where row_kind = 'release';
    create index if not exists idx_calendar_events_month
      on ${eventsTable}(country_code, scheduled_at);
    create table if not exists ${calendarStandardTablePolicy.sourceIdsTable} (
      provider_id text not null,
      source_event_id text not null,
      country_code text not null,
      metric_key text not null,
      period_key text not null,
      first_scheduled_date text not null,
      observed_at text not null,
      primary key(provider_id, source_event_id)
    );
    create table if not exists ${unmappedTable} (
      provider_id text not null,
      source_key text not null,
      detected_at text not null,
      raw_json text not null,
      reason text not null,
      -- **主键是「一个源 id 一条」**（Chief 2026-11-18）：detected_at 只是第一次失败的时刻，
      -- 放进主键会让每次采集都新增一行，同一个 id 积累出几十条重复（旧形状就是这样）。
      first_seen_at text,
      last_seen_at text,
      primary key(provider_id, source_key)
    );
  `)
  // 老副本的未映射表主键带着 `detected_at`：重建一次，**保留最早那次**（"第一次失败的事实"）。
  // 幂等：形状已经对了就不再重建。这一步不猜任何数据，只做去重。
  const unmappedShape = database.prepare(
    `select sql from sqlite_master where type = 'table' and name = '${unmappedTable}'`).get() as { sql: string } | undefined
  if (unmappedShape !== undefined && unmappedShape.sql.includes('detected_at)')) {
    // **一个事务**：重建里有 drop + rename，中途中断就会把表弄丢；失败整体回滚，旧表原样还在。
    database.exec('begin')
    try {
      database.exec(`
      create table if not exists ${unmappedTable}__by_source (
        provider_id text not null, source_key text not null, detected_at text not null,
        raw_json text not null, reason text not null,
        first_seen_at text, last_seen_at text, primary key(provider_id, source_key)
      );
      insert or ignore into ${unmappedTable}__by_source
        select provider_id, source_key, min(detected_at), raw_json, reason,
               min(detected_at), max(detected_at)
        from ${unmappedTable} group by provider_id, source_key;
      drop table ${unmappedTable};
      alter table ${unmappedTable}__by_source rename to ${unmappedTable};
    `)
      database.exec('commit')
    } catch (error) {
      database.exec('rollback')
      throw error
    }
  }
  /**
   * **缺值原因三列**（Chief 2026-11-19）：`missing_reason` / `missing_basis` / `missing_review_at`。
   *
   * 为什么进列而不是塞 `values_json`：巡检要按 SQL 查「发布日已过 + 没值 + 没原因」，JSON 里查不动。
   * 三条口径：`reason` 是闭集；有 `reason` 时 `value_state` 必须是 `missing`；有 `reason` 就必须同时有
   * `basis` 与 `review_at`（**没有依据和复检日期的不许标**，否则等于把「不知道」写成「已解释」）。
   *
   * 迁移幂等：先查 `pragma_table_info`，缺哪列补哪列——`alter table add column` 重复执行会报错。
   */
  const missingColumns: readonly [string, string][] = [
    ['missing_reason', 'text'],
    ['missing_basis', 'text'],
    ['missing_review_at', 'text'],
    // 数值列（架构师方案 §4）：只加列、不回填；旧行 NULL 由读侧表达成「数值未记录」。
    ['numeric_json', 'text'],
    // 我们判的档（R44 S1）：只加列、不回填；旧行 NULL＝未分级，下一次采集重写时自然补上。
    ['importance_grade', "text check(importance_grade in ('high', 'medium', 'low'))"],
    /**
     * **规则日程的四个结构字段**（架构师 2026-12-02）：同族身份、相位、日内时点、日期出处。
     *
     * 只加列、不回填：老行留 NULL＝「这条不是规则日程，或写它的时候还没有这四个字段」，
     * 读侧按「缺字段」处理（不许回退到「待定」，也不许由别的列猜相位）。
     * 四个都是闭集，`add column` 时带 `check`——写错了当场失败，比读侧猜一遍便宜。
     */
    ['family_key', 'text'],
    ['phase', "text check(phase in ('announcement', 'execution', 'effective', 'single'))"],
    ['day_timing', "text check(day_timing in ('after-close', 'close', 'open', 'all-day'))"],
    ['date_basis', "text check(date_basis in ('official', 'rule-derived'))"],
    /**
     * **网上回补值**（用户 2026-12-07）：按测度存分析师上网核到的值 + 来源（URL / 抓取时刻 / 片段）。
     * 单独一列、不进 values_json——那一列是来源给的值，混进去之后没人分得清哪个数是官方口径。
     * 只加列、不回填：旧行 NULL＝没有回补值。
     */
    ['web_backfill_json', 'text']
  ]
  const existingColumns = new Set((database.prepare(`pragma table_info(${eventsTable})`)
    .all() as { name: string }[]).map((column) => column.name))
  for (const [name, type] of missingColumns) {
    if (!existingColumns.has(name)) database.exec(`alter table ${eventsTable} add column ${name} ${type}`)
  }
  // 老副本是在 status 列之前建的：`create table if not exists` 不会补列，得显式迁移一次，
  // 缺列时按 `unknown` 回填（**不按日期猜**：日期推状态正是这条要防的）。
  const columns = database.prepare(`pragma table_info(${eventsTable})`).all() as { name: string }[]
  if (!columns.some((column) => column.name === 'status')) {
    database.exec(`alter table ${eventsTable} add column status text not null default 'unknown'`)
  }
  if (!columns.some((column) => column.name === 'identity_kind')) {
    database.exec(`alter table ${eventsTable} add column identity_kind text not null default 'code'`)
  }
  if (!columns.some((column) => column.name === 'source_label')) {
    database.exec(`alter table ${eventsTable} add column source_label text`)
  }
  // 迁移 18 的列：老副本没有它，`create table if not exists` 不会补。缺列就补，不猜内容。
  if (!columns.some((column) => column.name === 'source_label_en')) {
    database.exec(`alter table ${eventsTable} add column source_label_en text`)
  }
  if (!columns.some((column) => column.name === 'importance')) {
    database.exec(`alter table ${eventsTable} add column importance text`)
  }
  if (!columns.some((column) => column.name === 'series_id')) {
    database.exec(`alter table ${eventsTable} add column series_id text`)
  }
  if (!columns.some((column) => column.name === 'value_state')) {
    database.exec(`alter table ${eventsTable} add column value_state text`)
  }
  if (!columns.some((column) => column.name === 'release_dates_json')) {
    database.exec(`alter table ${eventsTable} add column release_dates_json text`)
  }
  if (!columns.some((column) => column.name === 'release_count')) {
    database.exec(`alter table ${eventsTable} add column release_count integer not null default 1`)
  }
  if (!columns.some((column) => column.name === 'event_type')) {
    database.exec(`alter table ${eventsTable} add column event_type text`)
  }
  if (!columns.some((column) => column.name === 'source_release_id')) {
    /**
     * **与迁移 16/18 同款**（Chief 2026-11-21 拍）：`pragma_table_info` 查过再 `add column`，
     * 重复执行无害、幂等；追加的是**可空列**，旧行留 `NULL`（＝「旧行、无法判别改排期」，不是缺数据），
     * 不重写、不回填、不 drop。**不另加 `mi_macro_calendar_migrations` marker**：那是「数据迁移只跑一次」
     * 的标记，加列本身幂等，再造一个版本号就成了两套语义。
     */
    database.exec(`alter table ${eventsTable} add column source_release_id text`)
  }
  if (!columns.some((column) => column.name === 'data_observed_at')) {
    // 老行没有这一列：按写入时刻回填（它是我们唯一有的事实），之后的写入按真值比。
    database.exec(`alter table ${eventsTable} add column data_observed_at text`)
    database.exec(`update ${eventsTable} set data_observed_at = observed_at where data_observed_at is null`)
  }
  /**
   * **迁移 27：值来源集合**（架构师 2026-11-28）。
   *
   * 标记原来读 `source_provider_id`，那是 last-write-wins：同一条发布被官方与市场双写命中同一行时，
   * 「市场 · 未验证」会随采集顺序出现/消失。新增一列 append-only 并集，写入端每次把当次来源并进去，
   * 标记按集合判（任一非官方 → 未验证，粘性）。
   *
   * **回填口径（我判的）**：旧行没有集合，只能用现有的 `source_provider_id` 初始化成单元素数组。
   * 这不是「历史上真的只有一个来源写过」，而是**唯一还能拿到的证据**：按别的口径（例如一律标未验证）
   * 会把真正只被官方写过的那批行也降级，那是用一个新的错误去纠一个旧的错误。
   * 已知局限写进提交说明：曾经被官方与市场都写过值、最后写者是官方的老行，回填后可能仍显示「已核验」，
   * 直到下一次写入把它补全。
   */
  if (!columns.some((column) => column.name === 'value_source_providers')) {
    database.exec(`alter table ${eventsTable} add column value_source_providers text not null default '[]'`)
    /**
     * 回填带 **consensus 旁证**（架构师 2026-11-28 R1）：官方三源不产 consensus，所以
     * `values_json` 里有非空 consensus 的行**必然**被市场源写过值（值是 json_patch 合并的，
     * 市场那几个数还在里面）。这类行回填成 `[source_provider_id, 'unattributed']`，判据自然判未验证。
     *
     * 为什么必须在这一版做：回填后集合都是单元素，「这一行是回填出来的」就永久丢了——以后
     * 纠正性迁移分不出「回填的官方单值」和「真只被官方写过的行」。而旁证是硬证据，不是猜测。
     */
    database.exec(`update ${eventsTable}
      set value_source_providers = case
        when json_valid(values_json)
          and json_extract(values_json, '$.consensus') is not null
          and trim(cast(json_extract(values_json, '$.consensus') as text)) <> ''
          then json_array(source_provider_id, 'unattributed')
        else json_array(source_provider_id) end
      where (value_source_providers is null or value_source_providers = '[]') and source_provider_id is not null`)
  }
  /**
   * **迁移 28：把订正补到「已经跑过 v27」的库上**（界面设计 2026-11-28 查出的真缺陷）。
   *
   * v27 的回填整段包在「列不存在」里。`c5681ce30` 先落过一次单值回填，于是凡是在那之后打开过库的
   * 环境，列已经存在 → 整段跳过 → 带 consensus 的老行仍是单元素，两面继续显示「已核验」
   * （只是两面错得一致）。两笔相隔 8 分钟，中途只要起过应用就会中这一档。
   *
   * 所以这步**不按列有无判**，而按证据判、并且是幂等数据订正：
   * `values_json` 有非空 consensus（官方三源不产 consensus → 必有市场源写过值）
   * 且集合长度为 1（还没补过）→ 追加 `'unattributed'`。append-only，与写侧同一套并集语义，
   * 重复跑不增生（补过之后长度是 2，不再命中）。
   */
  if (columns.some((column) => column.name === 'value_source_providers')) {
    database.exec(`update ${eventsTable}
      set value_source_providers = json_insert(value_source_providers, '$[#]', 'unattributed')
      where json_valid(values_json)
        and json_extract(values_json, '$.consensus') is not null
        and trim(cast(json_extract(values_json, '$.consensus') as text)) <> ''
        and json_valid(value_source_providers)
        and json_array_length(value_source_providers) = 1
        and instr(value_source_providers, '"unattributed"') = 0`)
  }
  // 存量回填一次：老行的 value_state 是空的，空着会让视图把它们当「没值」折掉。
  database.exec(`update ${eventsTable}
    set value_state = case when values_json = '{}' then 'missing' else 'present' end
    where value_state is null`)
}
