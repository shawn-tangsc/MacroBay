import type { createMacroCalendarSqlite } from './macroCalendarSqlite'

/**
 * 建表与迁移（DDL + 版本号）：从仓库里拆出来**原样搬过来**，语句与执行顺序一个字没改。
 *
 * 顺序本身就是契约：每条 `execute` 末尾的 `insert or ignore into mi_macro_calendar_migrations`
 * 是该版本的「已执行」标记，改顺序会让老库重放错版本。所以这里只搬文件，不改内容。
 *
 * **已发布的迁移块不许原地改。** 运行器每次启动都从头重放，但每块 DDL 都是
 * `create ... if not exists` + `insert or ignore`：老库上表已经存在，**建表整段会被跳过**，
 * 只有版本标记被忽略——于是「库里是旧形状、版本号却已经是这一版」，读写两侧一起炸，而且不报迁移错。
 * 改形状只有一个办法：**新开一个版本号**，在同一版本里按旧列存在与否原地重建（v26 就是这么救的：
 * 2026-11-26 用户的库里 v25 是 `call_share/put_share`，代码要的是 `open_interest_calls/puts`）。
 */
export function migrateMacroCalendarSchema(database: ReturnType<typeof createMacroCalendarSqlite>['database'], migrationExecutor?: (sql: string) => void): void {
  const execute = migrationExecutor ?? ((sql: string) => database.exec(sql))
  execute('begin')
  try {
    execute('create table if not exists mi_macro_calendar_migrations (version integer primary key); create table if not exists mi_macro_calendar_revisions (revision_id text primary key, event_key text not null, release_group_key text not null, event_family text not null, event_name_key text not null, country_code text not null, importance text not null, importance_grade text check(importance_grade in (\'high\',\'medium\',\'low\')), period_key text not null, lifecycle_state text not null, revision_kind text not null, scheduled_date text not null, scheduled_at text, published_at text, detected_at text not null, detected_at_ms integer not null, recorded_at text not null, actual_json text, previous_json text, consensus_json text, provider_id text not null, descriptor_id text not null, source_url text not null, raw_record_id text, evidence_hash text not null, evidence_refs_json text not null, snapshot_hash text not null, replaces_revision_id text, parser_version text not null, caveats_json text not null, schema_version integer not null, unique(event_key, snapshot_hash)); create index if not exists idx_mi_calendar_event_visible on mi_macro_calendar_revisions(event_key, detected_at_ms desc, recorded_at desc); create index if not exists idx_mi_calendar_month on mi_macro_calendar_revisions(scheduled_date, detected_at_ms desc); insert or ignore into mi_macro_calendar_migrations(version) values (1)')
    execute(`delete from mi_macro_calendar_revisions as old where old.provider_id != 'macro-calendar-fed' and exists (select 1 from mi_macro_calendar_revisions as current where current.event_key = old.event_key and ((case when current.provider_id = 'macro-calendar-bls' and current.descriptor_id = 'macro-calendar-bls-calendar-family-refresh-api-v2' and current.revision_kind in ('official-release','official-revision') then 3 when current.provider_id = 'macro-calendar-bls' and current.descriptor_id in ('macro-calendar-bls-python-schedule','macro-calendar-bls-calendar-family-refresh-api-v2') then 2 else 1 end) > (case when old.provider_id = 'macro-calendar-bls' and old.descriptor_id = 'macro-calendar-bls-calendar-family-refresh-api-v2' and old.revision_kind in ('official-release','official-revision') then 3 when old.provider_id = 'macro-calendar-bls' and old.descriptor_id in ('macro-calendar-bls-python-schedule','macro-calendar-bls-calendar-family-refresh-api-v2') then 2 else 1 end) or ((case when current.provider_id = 'macro-calendar-bls' and current.descriptor_id = 'macro-calendar-bls-calendar-family-refresh-api-v2' and current.revision_kind in ('official-release','official-revision') then 3 when current.provider_id = 'macro-calendar-bls' and current.descriptor_id in ('macro-calendar-bls-python-schedule','macro-calendar-bls-calendar-family-refresh-api-v2') then 2 else 1 end) = (case when old.provider_id = 'macro-calendar-bls' and old.descriptor_id = 'macro-calendar-bls-calendar-family-refresh-api-v2' and old.revision_kind in ('official-release','official-revision') then 3 when old.provider_id = 'macro-calendar-bls' and old.descriptor_id in ('macro-calendar-bls-python-schedule','macro-calendar-bls-calendar-family-refresh-api-v2') then 2 else 1 end) and (current.detected_at_ms > old.detected_at_ms or (current.detected_at_ms = old.detected_at_ms and (current.recorded_at > old.recorded_at or (current.recorded_at = old.recorded_at and current.revision_id > old.revision_id))))))); delete from mi_macro_calendar_revisions where provider_id = 'macro-calendar-bls' and (descriptor_id = 'macro-calendar-bls-employment-refresh-api' or (descriptor_id = 'macro-calendar-bls-ics-manual' and event_family in ('cpi','core-cpi'))); delete from mi_macro_calendar_revisions as manual where manual.provider_id = 'macro-calendar-bls' and manual.descriptor_id = 'macro-calendar-bls-ics-manual' and exists (select 1 from mi_macro_calendar_revisions as automatic where automatic.provider_id = 'macro-calendar-bls' and automatic.event_family = manual.event_family and automatic.event_name_key = manual.event_name_key and automatic.scheduled_date = manual.scheduled_date and automatic.descriptor_id in ('macro-calendar-bls-python-schedule','macro-calendar-bls-calendar-family-refresh-api-v2')); insert or ignore into mi_macro_calendar_migrations(version) values (2)`)
    execute("create table if not exists mi_bea_release_observation_state (release_group_key text primary key, schedule_fingerprint text not null, last_attempt_at text not null); create index if not exists idx_mi_bea_release_observation_attempt on mi_bea_release_observation_state(last_attempt_at); insert or ignore into mi_macro_calendar_migrations(version) values (3)")
    execute("create table if not exists mi_policy_path_facts (meeting_date text primary key, has_projection_materials integer not null default 0, target_lower real, target_upper real, vote_for integer, vote_against integer, dissents_json text, statement_url text, detected_at text not null, constraint mi_policy_path_facts_meeting_date check (meeting_date glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')); insert or ignore into mi_macro_calendar_migrations(version) values (4)")
    execute("create table if not exists mi_policy_path_observations (meeting_date text not null, at text not null, values_json text not null, quote_json text, primary key (meeting_date, at), constraint mi_policy_path_observations_meeting_date check (meeting_date glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')); create index if not exists idx_mi_policy_path_observations_at on mi_policy_path_observations(meeting_date, at desc); insert or ignore into mi_macro_calendar_migrations(version) values (5)")
    execute("create table if not exists mi_policy_path_sep (meeting_date text primary key, sep_json text not null, detected_at text not null, constraint mi_policy_path_sep_meeting_date check (meeting_date glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')); insert or ignore into mi_macro_calendar_migrations(version) values (6)")
    // The venue page the odds came from, so the number can be opened instead of trusted.
    execute("create table if not exists mi_policy_path_market (meeting_date text primary key, slug text not null, detected_at text not null, constraint mi_policy_path_market_meeting_date check (meeting_date glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')); insert or ignore into mi_macro_calendar_migrations(version) values (7)")
    /**
     * 首次落库 / 首次拿到实际值：**必须持久化**，不能事后从修订表聚合。
     *
     * `replaceCurrent` 对 BLS/BEA/0xRouter 是"删旧行再插入"：替换之后表里只剩最新一行，所以
     * `min(recorded_at)` 得到的是**这次替换的写入时刻**，`min(detected_at) where actual` 同理——
     * 第一次带值那行已经不存在了。侧表在首次插入时写一次，替换时保留，读取改查它。
     *
     * **旧事件不回填＝未知，从本笔起准确。** 不回填是刻意的：`replaces_revision_id` 从没被写入，
     * 凭现有行分不出"第一次插入"和"替换后仅存"，任何回填值都是推测；而迁移每次启动都会重跑，
     * 回填一次就会把推测**常态化**成"事实"。界面按"缺值不画那一行"，旧事件少一行是诚实的。
     *
     * **回收策略**：仓库里没有"彻底删除一个事件"的路径（`deleteByEvent` 只服务于替换，替换后
     * 同名事件仍在）。因此侧表行随事件长期保留。将来若新增真删除路径，必须在同一事务里按
     * `event_key` 删掉侧表行——否则同名事件重建会继承上一世的"创建时间"。
     */
    execute("create table if not exists mi_macro_calendar_event_first_seen (event_key text primary key, first_recorded_at text not null, first_actual_detected_at text); insert or ignore into mi_macro_calendar_migrations(version) values (8)")
    /**
     * 换源第一笔（双写）：Narwhal 的发布行先写自己的表，不动 0xRouter 的可见性。
     *
     * `release_id` 是主键——来源自己给的发布标识就是分组键，不再靠「国家+时刻+名称同族」的近似合并。
     * `date_basis` / `time_precision` 原样落库：`indicative` 的行到渲染层只显示日期。
     */
    execute("create table if not exists mi_macro_calendar_release_rows (release_id text primary key, provider_id text not null, country_code text not null, scheduled_date text not null, scheduled_at text, date_basis text not null check(date_basis in ('exact','indicative')), time_precision text not null check(time_precision in ('minute','date')), status text, values_json text not null, detected_at text not null, recorded_at text not null, schema_version integer not null); create index if not exists idx_mi_release_rows_day on mi_macro_calendar_release_rows(country_code, scheduled_date, release_id); insert or ignore into mi_macro_calendar_migrations(version) values (9)")
    /**
     * 首发布快照：**第一次**看到某期时写下当时的 `previous`，之后来源修订不覆盖。
     * 没有这一行＝「无法确认首发布值」，界面照实说，不回填 0、不拿修订值顶。
     */
    execute("create table if not exists mi_macro_calendar_first_published (release_key text primary key, provider_id text not null, first_previous_json text, first_actual_json text, captured_at text not null); insert or ignore into mi_macro_calendar_migrations(version) values (10)")
    /**
     * 收窄 `date_basis` 的取值：源里只有 `indicative` 与缺省（实测 1,987 条），`date-only` 没有出处。
     * SQLite 改不了 CHECK，只能重建表；**行原样搬过去**（没有 `date-only` 行可丢），索引重建。
     */
    execute("create table if not exists mi_macro_calendar_release_rows_v11 (release_id text primary key, provider_id text not null, country_code text not null, scheduled_date text not null, scheduled_at text, date_basis text not null check(date_basis in ('exact','indicative')), time_precision text not null check(time_precision in ('minute','date')), status text, values_json text not null, detected_at text not null, recorded_at text not null, schema_version integer not null); insert or ignore into mi_macro_calendar_release_rows_v11 select release_id, provider_id, country_code, scheduled_date, scheduled_at, date_basis, time_precision, status, values_json, detected_at, recorded_at, schema_version from mi_macro_calendar_release_rows where date_basis in ('exact','indicative'); drop table if exists mi_macro_calendar_release_rows; alter table mi_macro_calendar_release_rows_v11 rename to mi_macro_calendar_release_rows; create index if not exists idx_mi_release_rows_day on mi_macro_calendar_release_rows(country_code, scheduled_date, release_id); insert or ignore into mi_macro_calendar_migrations(version) values (11)")
    /**
     * **R44 S1：修订行也有我们判的档**（与标准行同名列）。旧 `importance` 列不动——它是源给的
     * （`not null`、官方源一律 high），覆盖它就丢掉源侧证据。
     *
     * 幂等：`pragma_table_info` + `alter table add column`，不加迁移 marker、不回填；
     * 旧行保持 NULL＝未分级（「只修以后」）。
     */
    const revisionColumns = new Set((database.prepare('pragma table_info(mi_macro_calendar_revisions)')
      .all() as { name: string }[]).map((column) => column.name))
    if (!revisionColumns.has('importance_grade')) {
      execute("alter table mi_macro_calendar_revisions add column importance_grade text check(importance_grade in (\'high\',\'medium\',\'low\'))")
    }
    /**
     * **R36 #34 第二半：事件解读的落库**（技术方案 §4；方案里写的迁移号 10 已被后面几笔占掉，实际是 12）。
     *
     * 主键带 `locale`：一份行只服务一种语言，中文解读端给英文读者是最显眼的错；
     * 语言变了重新生成一次，比展示错语言的文字便宜。
     * `data_key` = (实际值, 预期, 前值) 三项展示串的指纹：同一份数据只生成一次。
     * **只插不改，失败行例外**（`where state='failed'`）：`ready` 是那一刻的账，失败只是标记、可重试。
     */
    execute("create table if not exists mi_macro_calendar_event_interpretation (event_key text not null, data_key text not null, locale text not null check(locale in ('zh-CN','en-US')), state text not null check(state in ('ready','failed')), text text, model_ref text, generated_at text not null, snapshot_hash text not null, evidence_scope_json text not null, failure_code text, primary key (event_key, data_key, locale)); create index if not exists idx_mi_calendar_interpretation_event on mi_macro_calendar_event_interpretation(event_key, locale, generated_at desc); insert or ignore into mi_macro_calendar_migrations(version) values (12)")
    /**
     * **推送给客户的那一份原文**（用户 2026-12-12）：抽屉第一块必须与手机收到的**逐字一致**，
     * 所以推送成功时把「标题 + 正文」原样存这一列，抽屉读它，不再自己从解读表拼第二份。
     * 幂等加列；旧行 NULL＝那一版还没记（那时正文是截断版，不能假装与手机一样）。
     */
    const interpretationColumns = new Set((database.prepare('pragma table_info(mi_macro_calendar_event_interpretation)')
      .all() as { name: string }[]).map((column) => column.name))
    if (!interpretationColumns.has('delivered_json')) {
      execute("alter table mi_macro_calendar_event_interpretation add column delivered_json text")
    }
    /**
     * **R47：休市与法定假日按天落表**（技术方案 §2.1/§2.2）。版本 **22** 不是 13：
     * 这个库里还有一批「数据迁移」占着 13–21（它们由启动归一各写各的 marker，不走本文件的 DDL），
     * 真库 `mi_macro_calendar_migrations` 实测 15 条、max 21（2026-11-25 只读副本）。
     * 于是本轮从 `max(源码 12, 真库 21) + 1 = 22` 起——R46（期权到期）同要 22，先落者占 22。
     *
     * 两个设计点，改之前先读技术方案：
     * - `note_kind` 是**四值闭集**（休市 / 法定假日 / 半日市 / 延后开市）：半日市不是休市，
     *   把它存成 `closed` 读侧就得靠 `day_type` 过滤，漏一处就把半日市画成全天休市。
     * - `day` 存**源给的当地日历日**，不换成 UTC 日：把「周五 16:00 ET 收盘后」与「周六 UTC」
     *   混成一天，正是这一列要避免的错。
     */
    /**
     * **重生成要留历史**（用户 2026-12-13「已经生成的，也支持我手动再生成一遍」）：
     * 主键加 `generation`，每次重生成写新一行（旧稿仍可查）。老行一律 generation=1。
     * 搬家式迁移：建新表 → 原样搬 → 删旧表 → 改名 → 重建索引；只加一列，不改任何值。
     */
    execute("create table if not exists mi_macro_calendar_event_interpretation_v13 (event_key text not null, data_key text not null, locale text not null check(locale in ('zh-CN','en-US')), generation integer not null default 1, state text not null check(state in ('ready','failed')), text text, model_ref text, generated_at text not null, snapshot_hash text not null, evidence_scope_json text not null, failure_code text, delivered_json text, primary key (event_key, data_key, locale, generation))")
    const interpretationHasGeneration = (database.prepare('pragma table_info(mi_macro_calendar_event_interpretation)')
      .all() as { name: string }[]).some((column) => column.name === 'generation')
    if (!interpretationHasGeneration) {
      execute("insert or ignore into mi_macro_calendar_event_interpretation_v13 (event_key, data_key, locale, generation, state, text, model_ref, generated_at, snapshot_hash, evidence_scope_json, failure_code, delivered_json) select event_key, data_key, locale, 1, state, text, model_ref, generated_at, snapshot_hash, evidence_scope_json, failure_code, delivered_json from mi_macro_calendar_event_interpretation")
      execute("drop table mi_macro_calendar_event_interpretation")
      execute("alter table mi_macro_calendar_event_interpretation_v13 rename to mi_macro_calendar_event_interpretation")
    }
    execute("create index if not exists idx_mi_calendar_interpretation_event on mi_macro_calendar_event_interpretation(event_key, locale, generated_at desc)")
    execute("insert or ignore into mi_macro_calendar_migrations(version) values (29)")
    execute("create table if not exists mi_calendar_day_notes (day text not null, scope_kind text not null check(scope_kind in ('exchange','country')), scope_code text not null, note_kind text not null check(note_kind in ('closed','holiday','early-close','late-open')), holiday_key text, holiday_name text, day_type text, status text, close_local text, open_local text, source_provider_id text not null, observed_at text not null, primary key (day, scope_kind, scope_code, note_kind)); create index if not exists idx_mi_calendar_day_notes_month on mi_calendar_day_notes(day)")
    /**
     * **「这一年拉成功了吗」单独一张表**（技术方案 §2.2）：`dayNotesState` 由它算，不由「有没有行」算。
     * 少了这张表，「这一年一次都没拉到」与「这一年确实没有休市」就分不开——前者会被画成「今天开市」。
     * `failed` 不删旧行：旧年的休市照常显示，只是这一年退回「读不到」。
     */
    execute("create table if not exists mi_calendar_day_note_fetch (year integer not null, scope_kind text not null check(scope_kind in ('exchange','country')), scope_code text not null, state text not null check(state in ('ok','failed')), failure_code text, fetched_at text not null, primary key (year, scope_kind, scope_code, fetched_at)); insert or ignore into mi_macro_calendar_migrations(version) values (22)")
    /**
     * **R46：期权主到期的规模快照**（技术方案 §2.2）。版本 **23**：R47 先落占了 22，本条顺延。
     *
     * - 主键含 `observed_at`：同一到期日每轮各留一条、读侧取最新；「规模与看涨/看跌占比来自同一
     *   时刻」由**同一行**保证，不需要读侧再对齐两次采集。
     * - `notional_usd` 是**物化列**：验收要拿独立复算对零误差，读时算会让复算变成同一份代码自证。
     * - `notional_usd` 可为空而**不是 0**：缺标的价时它是「没数」，写成 0 就是编了一个数。
     * - 这张表只有采集侧写；事件行由规则生成，两者只靠 `expiry_date` 关联（§1）。
     */
    execute("create table if not exists mi_options_expiry_snapshots (expiry_date text not null, currency text not null check(currency in ('BTC','ETH')), observed_at text not null, source_provider_id text not null, open_interest_total real, open_interest_calls real, open_interest_puts real, notional_usd real, state text not null check(state in ('available','missing-underlying-price')), primary key (expiry_date, currency, observed_at)); create index if not exists idx_mi_options_expiry_day on mi_options_expiry_snapshots(expiry_date, currency, observed_at desc); insert or ignore into mi_macro_calendar_migrations(version) values (23)")
    /**
     * **源说每个月哪天几点到期**（迁移 24，用户 2026-11-26 拍：源优先、规则兜底）。
     *
     * - 一个月一行（`month` 主键）：同一轮再写是 upsert，源改了口径只覆盖这一行，不新增。
     * - 存 `scheduled_at` 整条瞬时：**源把到期挪到 07:30Z，这里就存 07:30Z**，不再套 08:00Z 规则值。
     * - 没有行就是「源没给这个月」：发起方据此退回规则，不在这里编一个值。
     * - 只服务**月度主到期**（`settlement_period='month'`）；日/周到期不进这张表。
     */
    execute("create table if not exists mi_options_expiry_month_schedule (month text primary key, expiry_date text not null, scheduled_at text not null, observed_at text not null, source_provider_id text not null); insert or ignore into mi_macro_calendar_migrations(version) values (24)")
    execute("create table if not exists mi_options_expiry_days (expiry_date text not null, currency text not null check(currency in ('BTC','ETH')), settlement_period text not null, expiry_at text not null, observed_at text not null, source_provider_id text not null, notional_usd real, open_interest_total real, open_interest_calls real, open_interest_puts real, state text not null check(state in ('available','missing-underlying-price')), missing_cause text check(missing_cause in ('noQuote','noUnderlyingPrice')), contract_count integer not null, check ((state = 'available' and notional_usd is not null and open_interest_total is not null and open_interest_calls is not null and open_interest_puts is not null) or (state = 'missing-underlying-price' and notional_usd is null and open_interest_total is null and open_interest_calls is null and open_interest_puts is null)), primary key (expiry_date, currency, settlement_period, observed_at, source_provider_id)); create index if not exists idx_mi_options_expiry_days_round on mi_options_expiry_days(observed_at, source_provider_id); create index if not exists idx_mi_options_expiry_days_day on mi_options_expiry_days(expiry_date, observed_at desc); create table if not exists mi_options_expiry_rounds (observed_at text not null, source_provider_id text not null, total_notional_usd real, state text not null check(state in ('available','missing-underlying-price')), scope_row_count integer not null, primary key (observed_at, source_provider_id)); insert or ignore into mi_macro_calendar_migrations(version) values (25)")
    /**
     * **v26：按档到期表原地重建**（2026-11-26 P0）。
     *
     * v25 那一版曾经把 `call_share` / `put_share` 落成列（后来改成存 OI 三分量：占比由读侧现算）。
     * 用户在那一版上跑过一次，库里的 `mi_options_expiry_days` 就是旧形状、版本号却已签到 25；
     * v25 的 `create table if not exists` 在老库上整段被跳过，于是写口每轮报
     * `table ... has no column named open_interest_calls`、读口 `no such column`，月页整页读不出。
     *
     * 这一版**不改 25**（改了在老库上永远不生效），只在旧列真的存在时原地重建：
     * 建新表 → 搬行（calls/puts 由 `total × share` 四舍五入还原）→ 删旧表 → 改名 → 重建两个索引。
     * 整块在迁移事务里，中途失败整库回滚；新库没有这两列，直接跳过。
     *
     * **旧行不满足新 CHECK 时按缺数处理**：`state='available'` 但任一数字为空的行，
     * 搬过来会违反「available 必须四个数都在」——这种行降成 `missing-underlying-price` 并清空数字，
     * 不编 0（0 是一个数，不是「没有」）。
     */
    const daysColumns = new Set((database.prepare('pragma table_info(mi_options_expiry_days)')
      .all() as { name: string }[]).map((column) => column.name))
    if (daysColumns.has('call_share') || daysColumns.has('put_share')) {
      execute('drop table if exists mi_options_expiry_days__v26')
      execute("create table mi_options_expiry_days__v26 (expiry_date text not null, currency text not null check(currency in ('BTC','ETH')), settlement_period text not null, expiry_at text not null, observed_at text not null, source_provider_id text not null, notional_usd real, open_interest_total real, open_interest_calls real, open_interest_puts real, state text not null check(state in ('available','missing-underlying-price')), missing_cause text check(missing_cause in ('noQuote','noUnderlyingPrice')), contract_count integer not null, check ((state = 'available' and notional_usd is not null and open_interest_total is not null and open_interest_calls is not null and open_interest_puts is not null) or (state = 'missing-underlying-price' and notional_usd is null and open_interest_total is null and open_interest_calls is null and open_interest_puts is null)), primary key (expiry_date, currency, settlement_period, observed_at, source_provider_id))")
      execute(`insert into mi_options_expiry_days__v26
        (expiry_date, currency, settlement_period, expiry_at, observed_at, source_provider_id,
         notional_usd, open_interest_total, open_interest_calls, open_interest_puts, state, missing_cause, contract_count)
        select expiry_date, currency, settlement_period, expiry_at, observed_at, source_provider_id,
          case when usable then notional_usd else null end,
          case when usable then open_interest_total else null end,
          case when usable then round(open_interest_total * call_share) else null end,
          case when usable then round(open_interest_total * put_share) else null end,
          case when usable then 'available' else 'missing-underlying-price' end,
          case when usable and missing_cause in ('noQuote','noUnderlyingPrice') then missing_cause else null end,
          contract_count
        from (
          select *, (state = 'available' and notional_usd is not null and open_interest_total is not null
            and call_share is not null and put_share is not null) as usable
          from mi_options_expiry_days
        )`)
      execute('drop table mi_options_expiry_days')
      execute('alter table mi_options_expiry_days__v26 rename to mi_options_expiry_days')
      execute('create index if not exists idx_mi_options_expiry_days_round on mi_options_expiry_days(observed_at, source_provider_id)')
      execute('create index if not exists idx_mi_options_expiry_days_day on mi_options_expiry_days(expiry_date, observed_at desc)')
    }
    execute('insert or ignore into mi_macro_calendar_migrations(version) values (26)')
    /**
     * **v27：值来源集合**（架构师 2026-11-28）——加列与回填在 `marketCalendarStandardSchema`
     * （那里的建表语句也带这一列），**版本号戳在这里**：迁移账本归这个文件，而标准表那一段也会被
     * 「只建标准表」的夹具直接调用，在那里戳会撞上不存在的台账表。
     *
     * 顺序是安全的：`marketCalendarRepository` 先跑本文件的迁移（建账本、戳 27），标准表随后建；
     * 新库第一次打开就有这一行，不需要等一次写入。
     */
    execute('insert or ignore into mi_macro_calendar_migrations(version) values (27)')
    /**
     * **v28：值来源集合的订正补跑**（带 consensus 的行追加 `'unattributed'`）。
     * 数据订正本体在 `marketCalendarStandardSchema`（它才知道列在不在），版本号仍戳在这里。
     */
    execute('insert or ignore into mi_macro_calendar_migrations(version) values (28)')
    execute('commit')
  } catch (error) {
    try { execute('rollback') } catch { /* Preserve the migration failure. */ }
    throw error
  }
}
